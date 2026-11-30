"""Train one variant of the author classifier, evaluate it, probe it, attribute it.

Variants (see cinnamon/neural/__init__.py):
  plain     author classifier (22 target authors + background), raw normalised text
  adv       + gradient-reversal head that predicts the book among the true author's train books
  adv_mask  adv on content-masked text (PROPN and words outside the background top-k -> UPOS)
  mask      masking without the adversary (ablation)

Writes into --out: metrics.json, train_log.json, preds.jsonl.gz (test/transfer/bg_test chunk
probabilities), attr.jsonl.gz (word-level integrated-gradients attributions for held-out
chunks), deletion.json (faithfulness check) and ckpt.pt (fp16 weights).
"""

from __future__ import annotations

import argparse
import collections
import gzip
import json
import math
import random
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

VARIANTS = {
    "plain": dict(mask=False, adv=0.0),
    "adv": dict(mask=False, adv=1.0),
    "adv_mask": dict(mask=True, adv=1.0),
    "mask": dict(mask=True, adv=0.0),
}


# ---------------------------------------------------------------- data

def load_chunks(data_dir: Path) -> tuple[list[dict], dict]:
    with gzip.open(data_dir / "chunks.jsonl.gz", "rt", encoding="utf-8") as f:
        chunks = [json.loads(line) for line in f]
    meta = json.loads((data_dir / "meta.json").read_text())
    return chunks, meta


def model_text(c: dict, mask: bool) -> tuple[str, list[tuple[int, int]]]:
    """Text the model sees and each token's (start, end) in it."""
    text, toks = c["text"], c["toks"]
    out, offs, pos = [], [], 0
    for i, (s, e, _rs, _re, upos, keep) in enumerate(toks):
        form = text[s:e] if (keep or not mask) else upos
        out.append(form)
        offs.append((pos, pos + len(form)))
        pos += len(form)
        gap = text[e: toks[i + 1][0]] if i + 1 < len(toks) else ""
        out.append(gap)
        pos += len(gap)
    return "".join(out), offs


def encode(chunks: list[dict], tok, mask: bool, max_len: int) -> None:
    """Add input_ids and word index per subword (-1 for special tokens) to each chunk."""
    texts, offs = zip(*(model_text(c, mask) for c in chunks))
    enc = tok(list(texts), truncation=True, max_length=max_len, return_offsets_mapping=True)
    for c, ids, om, text, wo in zip(chunks, enc["input_ids"], enc["offset_mapping"], texts, offs):
        char2word = np.full(len(text) + 1, -1, dtype=np.int32)
        for w, (a, b) in enumerate(wo):
            char2word[a:b] = w
        widx = []
        for a, b in om:
            if a == b:
                widx.append(-1)
            else:
                ws = char2word[a:b]
                ws = ws[ws >= 0]
                widx.append(int(ws[0]) if len(ws) else -1)
        c["ids"] = ids
        c["widx"] = widx
        c["forms"] = [text[a:b] for a, b in wo]


def collate(batch: list[dict], pad_id: int):
    n = max(len(c["ids"]) for c in batch)
    ids = torch.full((len(batch), n), pad_id, dtype=torch.long)
    att = torch.zeros((len(batch), n), dtype=torch.long)
    for i, c in enumerate(batch):
        ids[i, : len(c["ids"])] = torch.tensor(c["ids"])
        att[i, : len(c["ids"])] = 1
    return ids, att


# ---------------------------------------------------------------- model

class GradReverse(torch.autograd.Function):
    @staticmethod
    def forward(ctx, x, lam):
        ctx.lam = lam
        return x.view_as(x)

    @staticmethod
    def backward(ctx, g):
        return -ctx.lam * g, None


class AuthorModel(nn.Module):
    """Encoder, mean pooling, author head; optional book head behind gradient reversal."""

    def __init__(self, name: str, n_labels: int, n_books: int):
        super().__init__()
        from transformers import AutoModel

        self.enc = AutoModel.from_pretrained(name, add_pooling_layer=False)
        h = self.enc.config.hidden_size
        self.drop = nn.Dropout(0.1)
        self.author = nn.Linear(h, n_labels)
        self.book = nn.Sequential(nn.Linear(h, 256), nn.ReLU(), nn.Linear(256, n_books))

    def pool(self, input_ids=None, attention_mask=None, inputs_embeds=None):
        out = self.enc(input_ids=input_ids, attention_mask=attention_mask,
                       inputs_embeds=inputs_embeds).last_hidden_state
        m = attention_mask.unsqueeze(-1).to(out.dtype)
        return (out * m).sum(1) / m.sum(1)

    def forward(self, input_ids=None, attention_mask=None, inputs_embeds=None, lam=0.0, adv=False):
        z = self.pool(input_ids, attention_mask, inputs_embeds)
        logits = self.author(self.drop(z))
        book = self.book(GradReverse.apply(z, lam)) if adv else None
        return logits, book, z


# ---------------------------------------------------------------- train

def train(model, train_set, labels, book_index, allowed, args, dev, pad_id, log):
    lab = {a: i for i, a in enumerate(labels)}
    counts = collections.Counter(lab[c["author"] if c["role"] == "target" else "background"]
                                 for c in train_set)
    w = torch.tensor([sum(counts.values()) / (len(labels) * max(counts[i], 1))
                      for i in range(len(labels))], dtype=torch.float, device=dev)
    head_params = list(model.author.parameters()) + list(model.book.parameters())
    opt = torch.optim.AdamW([
        {"params": model.enc.parameters(), "lr": args.lr},
        {"params": head_params, "lr": args.head_lr},
    ], weight_decay=0.01)
    steps = args.epochs * math.ceil(len(train_set) / args.bs)
    warm = int(0.06 * steps)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: min(1.0, (s + 1) / max(warm, 1)) * max(0.0, (steps - s) / max(steps - warm, 1)))
    scaler = torch.amp.GradScaler("cuda", enabled=dev.type == "cuda")
    allowed = allowed.to(dev)
    rng = random.Random(args.seed)
    step, t0, run = 0, time.time(), collections.defaultdict(list)
    model.train()
    for ep in range(args.epochs):
        order = list(train_set)
        rng.shuffle(order)
        for i in range(0, len(order), args.bs):
            batch = order[i: i + args.bs]
            ids, att = collate(batch, pad_id)
            ids, att = ids.to(dev), att.to(dev)
            y = torch.tensor([lab[c["author"] if c["role"] == "target" else "background"]
                              for c in batch], device=dev)
            p = step / max(steps, 1)
            lam = args.adv * (2 / (1 + math.exp(-10 * p)) - 1) if args.adv > 0 else 0.0
            with torch.autocast(dev.type, dtype=torch.float16, enabled=dev.type == "cuda"):
                logits, book, _ = model(ids, att, lam=lam, adv=args.adv > 0)
            loss_a = F.cross_entropy(logits.float(), y, weight=w)
            loss = loss_a
            if args.adv > 0:
                tgt = [j for j, c in enumerate(batch) if c["role"] == "target"]
                if tgt:
                    # the adversary still learns at full strength while lam ramps up
                    bl = book.float()[tgt]
                    ya = y[tgt]
                    bl = bl.masked_fill(~allowed[ya], -1e4)
                    yb = torch.tensor([book_index[(batch[j]["author"], batch[j]["book"])] for j in tgt],
                                      device=dev)
                    loss_b = F.cross_entropy(bl, yb)
                    loss = loss + loss_b
                    run["loss_book"].append(loss_b.item())
                    run["acc_book"].append((bl.argmax(1) == yb).float().mean().item())
                    run["chance_book"].append(
                        (1 / allowed[ya].sum(1).float()).mean().item())
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            sched.step()
            run["loss_author"].append(loss_a.item())
            run["acc_author"].append((logits.argmax(1) == y).float().mean().item())
            step += 1
            if step % args.log_every == 0 or step == steps:
                rec = {"step": step, "epoch": ep, "lam": round(lam, 3),
                       "sec": round(time.time() - t0, 1),
                       "samples_per_sec": round(step * args.bs / (time.time() - t0), 2)}
                rec.update({k: round(float(np.mean(v)), 4) for k, v in run.items()})
                log.append(rec)
                print(json.dumps(rec), flush=True)
                run.clear()
    return {"steps": steps, "train_sec": round(time.time() - t0, 1)}


# ---------------------------------------------------------------- eval

@torch.no_grad()
def predict(model, chunks, args, dev, pad_id):
    model.eval()
    order = sorted(range(len(chunks)), key=lambda i: len(chunks[i]["ids"]))
    logp = [None] * len(chunks)
    feats = [None] * len(chunks)
    for i in range(0, len(order), args.eval_bs):
        idx = order[i: i + args.eval_bs]
        ids, att = collate([chunks[j] for j in idx], pad_id)
        with torch.autocast(dev.type, dtype=torch.float16, enabled=dev.type == "cuda"):
            logits, _, z = model(ids.to(dev), att.to(dev))
        lp = F.log_softmax(logits.float(), -1).cpu().numpy()
        zf = z.float().cpu().numpy()
        for k, j in enumerate(idx):
            logp[j] = lp[k]
            feats[j] = zf[k]
    return np.stack(logp), np.stack(feats)


def macro_f1(y, p, n):
    f1s = []
    for c in range(n):
        tp = np.sum((p == c) & (y == c))
        fp = np.sum((p == c) & (y != c))
        fn = np.sum((p != c) & (y == c))
        if tp + fn == 0:
            continue
        f1s.append(2 * tp / max(2 * tp + fp + fn, 1))
    return float(np.mean(f1s))


def evaluate(chunks, logp, labels, meta):
    lab = {a: i for i, a in enumerate(labels)}
    y = np.array([lab[c["author"]] if c["role"] == "target" else lab["background"] for c in chunks])
    pred = logp.argmax(1)
    sets = np.array([c["set"] for c in chunks])
    train_series = collections.defaultdict(set)
    for c in meta["_train_chunks_series"]:
        train_series[c[0]].add(c[1])

    def acc(mask):
        return float(np.mean(pred[mask] == y[mask])) if mask.any() else None

    def book_level(mask):
        books = collections.defaultdict(list)
        for i in np.where(mask)[0]:
            books[(chunks[i]["author"], chunks[i]["book"])].append(i)
        ok = []
        for idx in books.values():
            ok.append(int(logp[idx].mean(0).argmax() == y[idx[0]]))
        return (float(np.mean(ok)) if ok else None), len(ok)

    m = {}
    held = np.isin(sets, ["test", "bg_test"])
    m["test_chunk_acc"] = acc(held)
    m["test_macro_f1"] = macro_f1(y[held], pred[held], len(labels))
    tgt = sets == "test"
    m["test_target_chunk_acc"] = acc(tgt)
    m["test_target_macro_f1"] = macro_f1(y[tgt], pred[tgt], len(labels))
    m["test_bg_chunk_acc"] = acc(sets == "bg_test")
    m["test_target_book_acc"], m["n_test_target_books"] = book_level(tgt)
    m["test_bg_book_acc"], m["n_test_bg_books"] = book_level(sets == "bg_test")
    tr = sets == "transfer"
    m["transfer_chunk_acc"] = acc(tr)
    m["transfer_book_acc"], m["n_transfer_books"] = book_level(tr)
    status = np.array([
        ("no_series" if not c["series"] else
         "series_seen" if c["series"] in train_series[c["author"]] else "series_unseen")
        for c in chunks])
    for s in ("no_series", "series_seen", "series_unseen"):
        mk = tgt & (status == s)
        m[f"test_{s}_chunk_acc"] = acc(mk)
        m[f"test_{s}_book_acc"], m[f"n_test_{s}_books"] = book_level(mk)
    unseen = (tgt & (status == "series_unseen")) | tr
    m["unseen_series_chunk_acc"] = acc(unseen)
    m["unseen_series_book_acc"], m["n_unseen_series_books"] = book_level(unseen)
    per_author = {}
    for a in labels[:-1]:
        mk = tgt & (y == lab[a])
        per_author[a] = {"test": acc(mk), "transfer": acc(tr & (y == lab[a]))}
    m["per_author"] = per_author
    return m


def probe_books(chunks, feats, sets, seed=0):
    """Within-author book-ID probe (logistic regression, 5-fold CV, books balanced)."""
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import StratifiedKFold, cross_val_score
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler

    rng = random.Random(seed)
    res = {}
    for set_ in sets:
        by = collections.defaultdict(lambda: collections.defaultdict(list))
        for i, c in enumerate(chunks):
            if c["set"] == set_ and c["role"] == "target":
                by[c["author"]][c["book"]].append(i)
        accs, chances = {}, {}
        for a, books in by.items():
            if len(books) < 2:
                continue
            k = min(len(v) for v in books.values())
            if k < 5:
                continue
            idx, yy = [], []
            for bi, v in enumerate(sorted(books)):
                pick = rng.sample(books[v], k)
                idx += pick
                yy += [bi] * k
            clf = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, C=0.5))
            cv = StratifiedKFold(n_splits=min(5, k), shuffle=True, random_state=seed)
            accs[a] = float(cross_val_score(clf, feats[idx], np.array(yy), cv=cv).mean())
            chances[a] = 1 / len(books)
        if accs:
            acc = float(np.mean(list(accs.values())))
            ch = float(np.mean(list(chances.values())))
            res[set_] = {"acc": acc, "chance": ch, "kappa": (acc - ch) / (1 - ch),
                         "n_authors": len(accs), "per_author": accs}
    return res


# ---------------------------------------------------------------- attribution

def integrated_gradients(model, c, target, steps, dev, pad_id, special_ids, sub_bs):
    """IG of log p(target) w.r.t. word embeddings; baseline = <pad> for every non-special token."""
    ids = torch.tensor([c["ids"]], device=dev)
    att = torch.ones_like(ids)
    emb = model.enc.get_input_embeddings()
    with torch.no_grad():
        x = emb(ids)[0]
        base_ids = ids.clone()
        keep = torch.tensor([i in special_ids for i in c["ids"]], device=dev)
        base_ids[0, ~keep] = pad_id
        b = emb(base_ids)[0]
    diff = x - b
    alphas = (torch.arange(steps, device=dev, dtype=torch.float) + 0.5) / steps
    grads = torch.zeros_like(x)
    for i in range(0, steps, sub_bs):
        a = alphas[i: i + sub_bs].view(-1, 1, 1)
        inp = (b.unsqueeze(0) + a * diff.unsqueeze(0)).detach().requires_grad_(True)
        with torch.autocast(dev.type, dtype=torch.float16, enabled=dev.type == "cuda"):
            logits, _, _ = model(inputs_embeds=inp, attention_mask=att.expand(len(a), -1))
        lp = F.log_softmax(logits.float(), -1)[:, target].sum()
        (g,) = torch.autograd.grad(lp, inp)
        grads += g.float().sum(0)
    attr = (diff * grads / steps).sum(-1).float().cpu().numpy()
    with torch.no_grad(), torch.autocast(dev.type, dtype=torch.float16, enabled=dev.type == "cuda"):
        lo, _, _ = model(inputs_embeds=torch.stack([x, b]), attention_mask=att.expand(2, -1))
    lpx = F.log_softmax(lo.float(), -1)[:, target].cpu().numpy()
    return attr, float(lpx[0]), float(lpx[1])


def word_attr(c, tok_attr):
    n = len(c["forms"])
    wa = np.zeros(n)
    seen = np.zeros(n, dtype=bool)
    for a, w in zip(tok_attr, c["widx"]):
        if w >= 0:
            wa[w] += a
            seen[w] = True
    last = int(np.max(np.where(seen)[0])) + 1 if seen.any() else 0
    return wa[:last]


@torch.no_grad()
def deletion_check(model, c, target, wa, dev, mask_id, frac=0.1, seed=0):
    """Δ log p(target) after masking the top-frac attributed words vs random words."""
    n = len(wa)
    k = max(1, int(frac * n))
    top = set(np.argsort(-wa)[:k].tolist())
    rnd = set(random.Random(seed).sample(range(n), k))
    rows = []
    for chosen in (top, rnd):
        rows.append([mask_id if (w in chosen) else i for i, w in zip(c["ids"], c["widx"])])
    ids = torch.tensor([c["ids"]] + rows, device=dev)
    with torch.autocast(dev.type, dtype=torch.float16, enabled=dev.type == "cuda"):
        lo, _, _ = model(ids, torch.ones_like(ids))
    lp = F.log_softmax(lo.float(), -1)[:, target].cpu().numpy()
    return float(lp[1] - lp[0]), float(lp[2] - lp[0])


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--variant", choices=sorted(VARIANTS), required=True)
    ap.add_argument("--model", default="FacebookAI/roberta-base")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--bs", type=int, default=16)
    ap.add_argument("--eval-bs", type=int, default=64)
    ap.add_argument("--lr", type=float, default=3e-5)
    ap.add_argument("--head-lr", type=float, default=1e-3)
    ap.add_argument("--adv", type=float, default=None, help="override the variant's GRL lambda")
    ap.add_argument("--max-len", type=int, default=512)
    ap.add_argument("--ig-per-book", type=int, default=15)
    ap.add_argument("--ig-steps", type=int, default=32)
    ap.add_argument("--ig-sub-bs", type=int, default=16)
    ap.add_argument("--n-deletion", type=int, default=300)
    ap.add_argument("--ig-sets", default="test,transfer",
                    help="sets to attribute (comma-separated; probe = held-out train-book chunks)")
    ap.add_argument("--shard", default="0/1", help="attribute every n-th IG chunk: k/n")
    ap.add_argument("--init-ckpt", help="load weights from ckpt.pt instead of training")
    ap.add_argument("--attr-only", action="store_true", help="skip evaluation and probes")
    ap.add_argument("--probe-base", action="store_true", help="also probe the untrained encoder")
    ap.add_argument("--limit", type=int, default=0, help="smoke: cap chunks per set")
    ap.add_argument("--log-every", type=int, default=50)
    ap.add_argument("--seed", type=int, default=13)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = ap.parse_args(argv)
    cfg = VARIANTS[args.variant]
    args.adv = cfg["adv"] if args.adv is None else args.adv
    torch.manual_seed(args.seed)
    random.seed(args.seed)
    np.random.seed(args.seed)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    dev = torch.device(args.device)
    t_start = time.time()

    from transformers import AutoTokenizer

    chunks, meta = load_chunks(Path(args.data))
    if args.limit:
        per = collections.defaultdict(list)
        for c in chunks:
            per[c["set"]].append(c)
        rs = random.Random(args.seed)
        chunks = [c for v in per.values() for c in rs.sample(v, min(args.limit, len(v)))]
    labels = meta["labels"]
    tok = AutoTokenizer.from_pretrained(args.model)
    encode(chunks, tok, cfg["mask"], args.max_len)
    print("encoded", len(chunks), "chunks; mean subwords",
          round(float(np.mean([len(c["ids"]) for c in chunks])), 1), flush=True)

    train_set = [c for c in chunks if c["set"] in ("train", "bg_train")]
    books = sorted({(c["author"], c["book"]) for c in train_set if c["role"] == "target"})
    book_index = {b: i for i, b in enumerate(books)}
    allowed = torch.zeros((len(labels), len(books)), dtype=torch.bool)
    for (a, _), i in book_index.items():
        allowed[labels.index(a), i] = True
    meta["_train_chunks_series"] = sorted({(c["author"], c["series"]) for c in train_set
                                           if c["role"] == "target" and c["series"]})

    model = AuthorModel(args.model, len(labels), len(books)).to(dev)
    pad_id, mask_id = tok.pad_token_id, tok.mask_token_id
    special = set(tok.all_special_ids)
    held = [c for c in chunks if c["set"] in ("test", "transfer", "bg_test")]
    probe_set = [c for c in chunks if c["set"] in ("probe", "test", "transfer")]
    metrics = {"variant": args.variant, "args": vars(args), "n_train": len(train_set),
               "n_train_books": len(books)}

    if args.probe_base:
        _, fb = predict(model, probe_set, args, dev, pad_id)
        metrics["probe_base"] = probe_books(probe_set, fb, ["probe", "test"])
        print("probe base", json.dumps({k: v["kappa"] for k, v in metrics["probe_base"].items()}),
              flush=True)

    if args.init_ckpt:
        state = torch.load(args.init_ckpt, map_location="cpu")
        # the book head is not used at inference; skip it if the train books differ
        own = model.state_dict()
        state = {k: v.float() for k, v in state.items()
                 if not (k.startswith("book.") and v.shape != own[k].shape)}
        model.load_state_dict(state, strict=False)
        metrics["init_ckpt"] = args.init_ckpt
    else:
        log: list[dict] = []
        metrics["train"] = train(model, train_set, labels, book_index, allowed, args, dev,
                                 pad_id, log)
        (out / "train_log.json").write_text(json.dumps(log, indent=1))
        torch.save({k: v.half() for k, v in model.state_dict().items()}, out / "ckpt.pt")

    if not args.attr_only:
        logp, _ = predict(model, held, args, dev, pad_id)
        metrics["eval"] = evaluate(held, logp, labels, meta)
        print("eval", json.dumps({k: v for k, v in metrics["eval"].items() if k != "per_author"}),
              flush=True)
        with gzip.open(out / "preds.jsonl.gz", "wt") as f:
            for c, lp in zip(held, logp):
                f.write(json.dumps({"id": c["id"], "set": c["set"], "author": c["author"],
                                    "book": c["book"], "series": c["series"],
                                    "logp": [round(float(v), 4) for v in lp]}) + "\n")
        _, fp = predict(model, probe_set, args, dev, pad_id)
        metrics["probe"] = probe_books(probe_set, fp, ["probe", "test"])
        print("probe", json.dumps({k: v["kappa"] for k, v in metrics["probe"].items()}),
              flush=True)
    (out / "metrics.json").write_text(json.dumps(metrics, indent=1))

    # integrated gradients on held-out target chunks, evenly spread over each book
    # (--ig-per-book 0: all chunks); --shard k/n keeps every n-th chunk starting at k
    per_book = collections.defaultdict(list)
    for c in chunks:
        if c["set"] in args.ig_sets.split(",") and c["role"] == "target":
            per_book[(c["author"], c["book"])].append(c)
    ig_set = []
    for v in per_book.values():
        if args.ig_per_book <= 0:
            ig_set += v
            continue
        step = max(1, len(v) // args.ig_per_book)
        ig_set += v[::step][: args.ig_per_book]
    k, n_sh = (int(x) for x in args.shard.split("/"))
    ig_set = ig_set[k::n_sh]
    ig_logp, _ = predict(model, ig_set, args, dev, pad_id)
    lab = {a: i for i, a in enumerate(labels)}
    pred_of = {c["id"]: int(lp.argmax()) for c, lp in zip(ig_set, ig_logp)}
    model.eval()
    t0 = time.time()
    dels = []
    rel_err = []
    with gzip.open(out / "attr.jsonl.gz", "wt", encoding="utf-8") as f:
        for n, c in enumerate(ig_set):
            target = lab[c["author"]]
            ta, fx, fb_ = integrated_gradients(model, c, target, args.ig_steps, dev, pad_id,
                                               special, args.ig_sub_bs)
            wa = word_attr(c, ta)
            rel_err.append(abs(ta.sum() - (fx - fb_)) / max(abs(fx - fb_), 1e-6))
            words = [[t[2], t[3], form, t[4], t[5], round(float(a), 5)]
                     for t, form, a in zip(c["toks"], c["forms"], wa)]
            f.write(json.dumps({"id": c["id"], "path": c["path"], "author": c["author"],
                                "book": c["book"], "series": c["series"], "set": c["set"],
                                "pred": labels[pred_of[c["id"]]], "logp_x": round(fx, 4),
                                "logp_base": round(fb_, 4), "words": words},
                               ensure_ascii=False) + "\n")
            if n < args.n_deletion and len(wa) >= 10:
                dels.append(deletion_check(model, c, target, wa, dev, mask_id, seed=n))
            if n % 100 == 0:
                print(f"ig {n}/{len(ig_set)} {time.time() - t0:.0f}s", flush=True)
    dels_a = np.array(dels) if dels else np.zeros((0, 2))
    deletion = {"n": len(dels), "frac": 0.1,
                "mean_dlogp_top": float(dels_a[:, 0].mean()) if len(dels) else None,
                "mean_dlogp_random": float(dels_a[:, 1].mean()) if len(dels) else None,
                "ig_completeness_median_rel_err": float(np.median(rel_err)) if rel_err else None,
                "ig_sec": round(time.time() - t0, 1), "n_ig": len(ig_set)}
    (out / "deletion.json").write_text(json.dumps(deletion, indent=1))
    print("deletion", json.dumps(deletion), flush=True)
    metrics["deletion"] = deletion
    metrics["total_sec"] = round(time.time() - t_start, 1)
    (out / "metrics.json").write_text(json.dumps(metrics, indent=1))


if __name__ == "__main__":
    main()
