"""JSONL SAM 2 worker. Incoming points and returned contours are full-image relative."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import sys

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps
from sam2.build_sam import build_sam2_video_predictor
from sam2.sam2_image_predictor import SAM2ImagePredictor

ROOT = Path(__file__).resolve().parents[1]
PIXELS = 12_000_000
Image.MAX_IMAGE_PIXELS = PIXELS
torch.set_num_threads(min(4, os.cpu_count() or 1))
cv2.setNumThreads(1)


MODELS = {"tiny": ("t", "sam2.1_hiera_tiny.pt"), "small": ("s", "sam2.1_hiera_small.pt"),
          "base": ("b+", "sam2.1_hiera_base_plus.pt"), "large": ("l", "sam2.1_hiera_large.pt")}


def pick_device():
    if os.environ.get("HOWMUCH_SAM_DEVICE"):
        return os.environ["HOWMUCH_SAM_DEVICE"]
    if torch.cuda.is_available():
        return "cuda"
    return "mps" if torch.backends.mps.is_available() else "cpu"


def pick_model(device):
    """One-shot cut-outs can afford the big model on a GPU (0.8 s on Apple M2 Pro); a plain CPU keeps the tiny one."""
    wanted = os.environ.get("HOWMUCH_SAM_MODEL", "auto")
    if wanted == "auto":
        wanted = "large" if device in ("cuda", "mps") else "tiny"
    if wanted not in MODELS or not (ROOT / ".howmuch/sam" / MODELS[wanted][1]).exists():
        wanted = "tiny"
    return wanted


def load_model():
    device = pick_device()
    kind = pick_model(device)
    code, name = MODELS[kind]
    model = build_sam2_video_predictor(f"configs/sam2.1/sam2.1_hiera_{code}.yaml", str(ROOT / ".howmuch/sam" / name),
                       device=device, apply_postprocessing=False)
    print(f"segmentation model {kind} on {device}", file=sys.stderr, flush=True)
    return SAM2ImagePredictor(model, max_hole_area=0, max_sprinkle_area=0)


def clean_mask(mask):
    """Drop speckle and pinholes: keep components over 0.4% of the object and fill holes under 0.3%."""
    m = mask.astype("uint8")
    total = int(m.sum())
    if total == 0:
        return mask
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    keep = np.zeros_like(m)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= max(8, 0.004 * total) or i == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA])):
            keep[lab == i] = 1
    inv = (1 - keep).astype("uint8")
    n, lab, stats, _ = cv2.connectedComponentsWithStats(inv, connectivity=4)
    for i in range(1, n):
        x, y, w, h = stats[i, :4]
        touches = x == 0 or y == 0 or x + w == keep.shape[1] or y + h == keep.shape[0]
        if not touches and stats[i, cv2.CC_STAT_AREA] <= max(6, 0.003 * total):
            keep[lab == i] = 1
    return keep.astype(bool)


def read_image(data):
    encoded = data.split(",", 1)[1]
    if len(encoded) > 8_000_000:
        raise ValueError("image_too_large")
    with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as original:
        if original.format not in {"PNG", "JPEG", "WEBP"} or original.width * original.height > PIXELS:
            raise ValueError("invalid_image")
        image = ImageOps.exif_transpose(original).convert("RGB")
        image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        return np.array(image)


def encode(mask, rgb, cutout=True):
    if cutout:
        mask = clean_mask(mask)
    h, w = mask.shape
    contours, hierarchy = cv2.findContours(mask.astype("uint8"), cv2.RETR_CCOMP,
                                           cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    ranked = sorted(range(len(contours)), key=lambda i: cv2.contourArea(contours[i]), reverse=True)
    rings = []
    for i in ranked[:16]:
        c = contours[i]
        if cv2.contourArea(c) < 6:
            continue
        p = cv2.approxPolyDP(c, max(0.5, 0.0013 * cv2.arcLength(c, True)), True)
        if len(p) >= 3:
            rings.append([{"x": round(float(x) / w, 6), "y": round(float(y) / h, 6)}
                          for x, y in p.reshape(-1, 2)])
    if not rings:
        return None
    x, y, bw, bh = cv2.boundingRect(mask.astype("uint8"))
    if not cutout:   # live tracking only needs the outline: skip the PNG
        return {"x": x/w, "y": y/h, "width": bw/w, "height": bh/h, "polygon": rings[0], "contours": rings}
    crop_mask = mask[y:y+bh, x:x+bw]
    soft = cv2.GaussianBlur(crop_mask.astype("uint8") * 255, (0, 0), 0.9)   # 1 px anti-aliased edge instead of stair steps
    soft[crop_mask & (soft < 200)] = 200
    rgba = np.dstack((rgb[y:y+bh, x:x+bw], soft))
    rgba[soft == 0] = 0  # Do not send RGB data for non-selected pixels.
    out = io.BytesIO()
    Image.fromarray(rgba).save(out, format="PNG", compress_level=3)
    return {"x": x/w, "y": y/h, "width": bw/w, "height": bh/h,
            "polygon": rings[0], "contours": rings,
            "cutoutDataUrl": "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()}


def segment_stroke(predictor, rgb, stroke):
    """The user rubbed over the object: every point of the stroke lies on it, so all of them prompt ONE mask."""
    h, w = rgb.shape[:2]
    coords = np.rint(np.array([(p["x"], p["y"]) for p in stroke]) * [w-1, h-1]).astype("float32")
    masks, scores, _ = predictor.predict(point_coords=coords, point_labels=np.ones(len(coords), dtype="int32"), multimask_output=True)
    best = None
    px = coords.astype(int)
    for mask, score in zip(masks, scores):
        mask = mask.astype(bool)
        area = np.count_nonzero(mask)
        if area < max(16, .001*w*h) or area > .9*w*h:
            continue
        near = cv2.dilate(mask.astype("uint8"), np.ones((9, 9), "uint8")).astype(bool)
        covered = float(np.mean(near[px[:, 1], px[:, 0]]))   # the finger may slip a little over the edge
        rank = float(score) + 2 * covered
        if covered >= .6 and (best is None or rank > best[0]):
            best = (rank, mask)
    selection = encode(best[1], rgb) if best else None
    return [selection] if selection else []


def segment(predictor, request, detector=None):
    rgb = read_image(request["image"])
    h, w = rgb.shape[:2]
    predictor.set_image(rgb)
    point, hint, stroke = request.get("point"), request.get("selection"), request.get("stroke")
    if stroke:
        return segment_stroke(predictor, rgb, stroke)
    auto = point is None and hint is None
    region = None
    box = None
    if point:
        pts = np.array([[point["x"], point["y"]]])
    elif hint:
        box = np.array([hint["x"], hint["y"], hint["x"] + hint["width"], hint["y"] + hint["height"]]) * [w, h, w, h]
        region = np.zeros((h, w), dtype="uint8")
        points = hint.get("polygon", [])
        if len(points) >= 3:
            polygon = np.int32([[p["x"] * (w-1), p["y"] * (h-1)] for p in points])
            cv2.fillPoly(region, [polygon], 1)
        else:
            x, y, x2, y2 = box.astype(int)
            region[y:y2+1, x:x2+1] = 1
        region = region.astype(bool)
        pts = None
    else:
        pos = np.arange(0.1, 1.0, 0.2)
        pts = np.array([(x, y) for y in pos for x in pos])
    coords = None if pts is None else np.rint(pts * [w-1, h-1]).astype("float32")
    candidates = []
    batches = [None] if coords is None else [coords[i:i+5, None, :] for i in range(0, len(coords), 5)]
    for batch in batches:
        masks, scores, _ = predictor.predict(point_coords=batch,
            point_labels=None if batch is None else np.ones(batch.shape[:2], dtype="int32"),
            box=box, multimask_output=True)
        if masks.ndim == 3:
            masks, scores = masks[None, ...], scores[None, ...]
        for index, (group, quality) in enumerate(zip(masks, scores)):
            options = []
            for mask, score in zip(group, quality):
                mask = mask.astype(bool)
                area = np.count_nonzero(mask)
                fraction = area / (w*h)
                ys, xs = np.where(mask)
                bbox_fraction = ((xs.max()-xs.min()+1)*(ys.max()-ys.min()+1)/(w*h)) if len(xs) else 1.0
                if area < max(16, .001*w*h) or (auto and (fraction < 0.006 or fraction > 0.45 or bbox_fraction > 0.70 or score < 0.7)):
                    continue
                if batch is not None:
                    px, py = batch[index, 0].astype(int)
                    if not mask[py, px]:
                        continue
                edges = [mask[0, :], mask[-1, :], mask[:, 0], mask[:, -1]]
                if auto and (sum(e.mean() > 0.12 for e in edges) >= 2 or bbox_fraction > 0.70):
                    continue
                rank = float(score)
                if region is not None:
                    inside = np.count_nonzero(region & mask)
                    if inside / area < .65:
                        continue
                    rank += 1.5 * inside / max(1, np.count_nonzero(region | mask)) + inside / area
                if auto:
                    rank += 0.16 * min(fraction, .20) / .20
                elif region is None and fraction < .008:
                    rank -= .65
                elif region is None and fraction > .8:
                    rank -= .4
                options.append((rank, area, mask))
            if options:
                candidates.append(max(options, key=lambda item: item[0]))
    chosen = []
    for score, area, mask in sorted(candidates, key=lambda c: c[0], reverse=True):
        if any(np.count_nonzero(mask & old) / min(area, old_area) > .66 for _, old_area, old in chosen):
            continue
        chosen.append((score, area, mask))
        if len(chosen) == (4 if auto else 1):
            break
    # Coverage rescue only: keep accepted grid masks; the detector is never a
    # gate for an unknown product and never runs on point or drawing requests.
    if auto and detector is not None and len(chosen) < 4:
        for box in detector.boxes(rgb):
            x1, y1, x2, y2 = np.rint(box).astype(int)
            box_area = max(1, (x2-x1)*(y2-y1))
            if any(mask[y1:y2,x1:x2].sum() / min(box_area, area) > .58
                   for _,area,mask in chosen):
                continue
            masks, scores, _ = predictor.predict(box=box,multimask_output=True)
            for i in np.argsort(scores)[::-1]:
                mask = masks[i].astype(bool); area = int(mask.sum())
                if scores[i] < .72 or not .001*w*h < area < .55*w*h:
                    continue
                if mask[y1:y2,x1:x2].sum() < .7 * area or area < .13 * box_area:
                    continue
                if any((mask & old).sum() / min(area, old_area) > .66 for _, old_area, old in chosen):
                    continue
                chosen.append((float(scores[i]), area, mask))
                break
            if len(chosen) == 4:
                break
    return [selection for _, _, mask in chosen if (selection := encode(mask, rgb))]


TRACKERS = {}      # sid -> [TrackSession, last_used]
MAX_TRACKERS, TRACK_TTL = 6, 60
_tracker_model = None


def tracker_model():
    """A second, smaller-input SAM 2 just for following objects: 512 px input is ~5x faster than 1024 with similar masks."""
    global _tracker_model
    if _tracker_model is None:
        import time as _t
        dev = os.environ.get("HOWMUCH_TRACK_DEVICE") or ("mps" if torch.backends.mps.is_available() else "cpu")
        size = int(os.environ.get("HOWMUCH_TRACK_SIZE", "512"))
        _tracker_model = build_sam2_video_predictor("configs/sam2.1/sam2.1_hiera_t.yaml", str(ROOT / ".howmuch/sam/sam2.1_hiera_tiny.pt"),
                                                    device=dev, apply_postprocessing=False,
                                                    hydra_overrides_extra=[f"++model.image_size={size}"])
        print("Tracker ready:", dev, size, file=sys.stderr, flush=True)
    return _tracker_model


def track_op(t):
    import time
    from sam_track import TrackSession, ring_mask
    now = time.time()
    for sid in [k for k, v in TRACKERS.items() if now - v[1] > TRACK_TTL]:
        del TRACKERS[sid]
    sid, op = str(t.get("sid", "")), t.get("op")
    if op == "end":
        TRACKERS.pop(sid, None)
        return {"track": {"ok": True}}
    rgb = read_image(t["image"])
    if op == "start":
        h, w = rgb.shape[:2]
        rings = t.get("contours") or []
        seed = ring_mask(rings, h, w)
        count = int(seed.sum())
        if count < 16 or count >= .9 * h * w:
            return {"track": {"ok": False}}
        while len(TRACKERS) >= MAX_TRACKERS:
            del TRACKERS[min(TRACKERS, key=lambda k: TRACKERS[k][1])]
        TRACKERS[sid] = [TrackSession(tracker_model(), rgb, seed), now]
        return {"track": {"ok": True}}
    if op == "step":
        entry = TRACKERS.get(sid)
        if not entry:
            return {"track": {"ok": True, "tracked": False, "reason": "no_session"}}
        mask, present = entry[0].step(rgb)
        entry[1] = now
        sel = encode(mask, rgb, cutout=False) if mask is not None else None
        if sel is None:
            TRACKERS.pop(sid, None)
            return {"track": {"ok": True, "tracked": False, "reason": "lost"}}
        return {"track": {"ok": True, "tracked": True, "score": round(present, 2), "selection": sel}}
    return {"track": {"ok": False}}


def propagate(model, request):
    """Two-frame SAM memory; no filenames, video handles or reused session state."""
    p = request["propagation"]
    prev, current = read_image(p["previousImageDataUrl"]), read_image(request["image"])
    if current.shape != prev.shape:
        return []
    h, w = current.shape[:2]
    seed = np.zeros((h, w), dtype="uint8")
    rings = p["selection"].get("contours") or [p["selection"]["polygon"]]
    paths = [np.int32([[round(pt["x"]*(w-1)), round(pt["y"]*(h-1))] for pt in ring]) for ring in rings]
    cv2.fillPoly(seed, paths, 1)  # even-odd fill preserves holes
    count = int(seed.sum())
    if count < 16 or count >= .9*h*w:
        return []
    size = model.image_size
    rgb = np.stack([cv2.resize(frame, (size,size), interpolation=cv2.INTER_LINEAR) for frame in (prev,current)])
    images = torch.from_numpy(rgb).permute(0,3,1,2).float().div_(255)
    images.sub_(torch.tensor([.485,.456,.406])[None,:,None,None]).div_(torch.tensor([.229,.224,.225])[None,:,None,None])
    # Same fields as the pinned upstream init_state, which normally loads a
    # video path from disk. The only replaced step is its frame loader.
    state = dict(images=images,num_frames=2,video_height=h,video_width=w,device=model.device,
                 storage_device=model.device,offload_video_to_cpu=True,offload_state_to_cpu=False,
                 obj_ids=[], **{k:{} for k in ("point_inputs_per_obj","mask_inputs_per_obj","cached_features",
                 "constants","obj_id_to_idx","obj_idx_to_id","output_dict_per_obj","temp_output_dict_per_obj",
                 "frames_tracked_per_obj")})
    try:
        model.add_new_mask(state, frame_idx=0, obj_id=1, mask=seed)
        for idx, _, logits in model.propagate_in_video(state,start_frame_idx=1,max_frame_num_to_track=1):
            if idx != 1:
                continue
            scores = logits[0,0].float().cpu().numpy()
            mask = scores>0
            area = int(mask.sum())
            if not max(16,count*.14) <= area <= min(count*5,.92*h*w) or np.mean(scores[mask]>2)<.65:
                return []
            result = encode(mask,current)
            return [result] if result else []
        return []
    finally:
        state.clear()


def sam_box_at(predictor, body):
    """Single-model tight object bounding box using SAM 2.1 point prompt (skips PNG cutout encoding)."""
    rgb = read_image(body["image"])
    h, w = rgb.shape[:2]
    pt = body["point"]
    predictor.set_image(rgb)
    masks, scores, _ = predictor.predict(
        point_coords=np.array([[pt["x"] * (w - 1), pt["y"] * (h - 1)]], dtype=np.float32),
        point_labels=np.array([1], dtype=np.int32),
        multimask_output=True,
    )
    # Pick the highest-scoring non-giant mask (prefer individual item over full shelf/background).
    best_mask = None
    best_score = -1e9
    for m, sc in zip(masks, scores):
        area = float(m.sum()) / max(1, h * w)
        if area < 0.003 or area > 0.72:
            continue
        # Mild preference against huge background masks when a tighter high-score object mask exists
        rank = float(sc) - (0.25 if area > 0.45 else 0.0)
        if rank > best_score:
            best_score = rank
            best_mask = m
    if best_mask is None:
        idx = int(np.argmax(scores))
        best_mask = masks[idx]
    cleaned = clean_mask(best_mask > 0)
    ys, xs = np.nonzero(cleaned)
    if xs.size < 8:
        return []
    x1, x2 = float(xs.min()) / w, float(xs.max() + 1) / w
    y1, y2 = float(ys.min()) / h, float(ys.max() + 1) / h
    bw, bh = max(0.02, x2 - x1), max(0.02, y2 - y1)
    x, y, bw, bh = [round(v, 4) for v in (x1, y1, min(1.0 - x1, bw), min(1.0 - y1, bh))]
    poly = [{"x": x, "y": y}, {"x": round(x + bw, 4), "y": y}, {"x": round(x + bw, 4), "y": round(y + bh, 4)}, {"x": x, "y": round(y + bh, 4)}]
    return [{"x": x, "y": y, "width": bw, "height": bh, "polygon": poly, "contours": [poly]}]


def main():
    if os.environ.get("HOWMUCH_WORKER_ROLE") == "track":
        # Tracking-only process: just the tracker model (loaded now so the first selection is not slow).
        with contextlib.redirect_stdout(sys.stderr):
            tracker_model()
        for line in sys.stdin:
            try:
                body = json.loads(line)
                with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
                    result = track_op(body["track"])
            except Exception as exc:
                print("Track failed:", type(exc).__name__, str(exc)[:180], file=sys.stderr, flush=True)
                result = {"track": {"ok": False}}
            print(json.dumps(result, separators=(",", ":")), flush=True)
        return
    with contextlib.redirect_stdout(sys.stderr):
        predictor = load_model()
        detector = None
        if os.environ.get("HOWMUCH_DETECTOR", "auto") != "off" and (ROOT / ".howmuch/sam/nanodet.onnx").is_file():
            from detector import NanoDet
            try:
                detector = NanoDet()
            except (OSError, ValueError, cv2.error) as err:
                print("NanoDet not loaded; using SAM grid:", type(err).__name__, file=sys.stderr, flush=True)
    for line in sys.stdin:
        try:
            body = json.loads(line)
            if "track" in body:
                with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
                    result = track_op(body["track"])
                print(json.dumps(result, separators=(",", ":")), flush=True)
                body = result = None
                continue
            with contextlib.redirect_stdout(sys.stderr), torch.inference_mode():
                if body.get("boxOnly") and body.get("point"):
                    selections = sam_box_at(predictor, body)
                    model_name = "SAM 2.1"
                else:
                    selections = propagate(predictor.model,body) if body.get("propagation") else segment(predictor, body, detector)
                    model_name = "SAM 2.1"
            result = {"selections": selections, "model": model_name,
                      "mode": "box_detection" if body.get("boxOnly") else ("video_propagation" if body.get("propagation") else "image_segmentation")}
        except Exception as exc:
            print("Segment failed:", type(exc).__name__, str(exc)[:180], file=sys.stderr, flush=True)
            result = {"error": "segment_failed"}
        print(json.dumps(result, separators=(",", ":")), flush=True)
        predictor.reset_predictor()
        line = body = selections = result = None


if __name__ == "__main__":
    main()
