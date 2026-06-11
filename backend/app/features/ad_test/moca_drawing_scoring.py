from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable
from xml.etree import ElementTree as ET

from PIL import Image, ImageDraw

from app.core.config import ASSESSMENT_BANKS_DIR

_MOCA_BATTERY = "moca-8.3-mandarin"
_TRAIL_TASK_ID = "moca-trail-making"
_BED_TASK_ID = "moca-bed-copy"
_CLOCK_TASK_ID = "moca-clock-drawing"

_TRAIL_ANCHORS = [
    {"label": "1", "x": 92.0, "y": 24.0, "radius": 21.0},
    {"label": "一", "x": 204.0, "y": 24.0, "radius": 21.0},
    {"label": "2", "x": 181.76, "y": 100.57, "radius": 21.0},
    {"label": "二", "x": 263.99, "y": 102.08, "radius": 21.0},
    {"label": "3", "x": 261.18, "y": 208.01, "radius": 21.0},
    {"label": "三", "x": 162.0, "y": 192.0, "radius": 21.0},
    {"label": "4", "x": 92.63, "y": 128.73, "radius": 21.0},
    {"label": "四", "x": 22.0, "y": 81.55, "radius": 21.0},
    {"label": "5", "x": 37.4, "y": 194.38, "radius": 21.0},
    {"label": "五", "x": 92.0, "y": 254.0, "radius": 21.0},
]
_TRAIL_EXPECTED_SEQUENCE = [item["label"] for item in _TRAIL_ANCHORS]
_TRAIL_VIEW_SIZE = (293.0, 305.0)


@dataclass
class StrokeInfo:
    id: str
    tool: str
    size: float
    points: list[tuple[float, float]]


@dataclass
class PolylineRun:
    stroke_id: str
    orientation: str
    start: tuple[float, float]
    end: tuple[float, float]
    length: float


def _safe_float(value: object, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _distance(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _stroke_length(points: list[tuple[float, float]]) -> float:
    if len(points) < 2:
        return 0.0
    return sum(_distance(points[idx - 1], points[idx]) for idx in range(1, len(points)))


def _stroke_bounds(points: list[tuple[float, float]]) -> tuple[float, float, float, float]:
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return min(xs), min(ys), max(xs), max(ys)


def _midpoint(a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
    return ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)


def _normalize_angle(value: float) -> float:
    normalized = value % 360.0
    return normalized if normalized >= 0 else normalized + 360.0


def _clock_angle(center: tuple[float, float], point: tuple[float, float]) -> float:
    dx = point[0] - center[0]
    dy = point[1] - center[1]
    return _normalize_angle(math.degrees(math.atan2(dy, dx)) + 90.0)


def _angle_error(value: float, target: float) -> float:
    diff = abs(_normalize_angle(value) - _normalize_angle(target))
    return min(diff, 360.0 - diff)


def _iter_strokes(artifact: dict) -> list[StrokeInfo]:
    raw_strokes = artifact.get("strokes") or []
    strokes: list[StrokeInfo] = []
    for raw in raw_strokes:
        if not isinstance(raw, dict):
            continue
        raw_points = raw.get("points") or []
        points = [
            (_safe_float(point.get("x")), _safe_float(point.get("y")))
            for point in raw_points
            if isinstance(point, dict)
        ]
        if not points:
            continue
        strokes.append(
            StrokeInfo(
                id=str(raw.get("id") or ""),
                tool=str(raw.get("tool") or "pen"),
                size=max(1.0, _safe_float(raw.get("size"), 1.0)),
                points=points,
            )
        )
    return strokes


def _iter_pen_strokes(artifact: dict) -> list[StrokeInfo]:
    return [stroke for stroke in _iter_strokes(artifact) if stroke.tool != "eraser"]


def _overall_pen_bounds(strokes: list[StrokeInfo]) -> tuple[float, float, float, float] | None:
    points = [point for stroke in strokes for point in stroke.points]
    if not points:
        return None
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return min(xs), min(ys), max(xs), max(ys)


def _simplify_points(points: list[tuple[float, float]], min_distance: float = 3.0) -> list[tuple[float, float]]:
    if len(points) <= 2:
        return points[:]
    simplified = [points[0]]
    for point in points[1:-1]:
        if _distance(point, simplified[-1]) >= min_distance:
            simplified.append(point)
    simplified.append(points[-1])
    return simplified


def _orientation(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _on_segment(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float], tol: float = 1.0) -> bool:
    return (
        min(a[0], b[0]) - tol <= c[0] <= max(a[0], b[0]) + tol
        and min(a[1], b[1]) - tol <= c[1] <= max(a[1], b[1]) + tol
    )


def _segments_intersect(
    first: tuple[tuple[float, float], tuple[float, float]],
    second: tuple[tuple[float, float], tuple[float, float]],
    tol: float = 0.75,
) -> bool:
    a, b = first
    c, d = second
    if min(_distance(a, c), _distance(a, d), _distance(b, c), _distance(b, d)) <= tol:
        return False

    o1 = _orientation(a, b, c)
    o2 = _orientation(a, b, d)
    o3 = _orientation(c, d, a)
    o4 = _orientation(c, d, b)

    if (o1 > 0 > o2 or o1 < 0 < o2) and (o3 > 0 > o4 or o3 < 0 < o4):
        return True

    if abs(o1) <= tol and _on_segment(a, b, c, tol):
        return True
    if abs(o2) <= tol and _on_segment(a, b, d, tol):
        return True
    if abs(o3) <= tol and _on_segment(c, d, a, tol):
        return True
    if abs(o4) <= tol and _on_segment(c, d, b, tol):
        return True
    return False


def _line_intersection_point(
    first: tuple[tuple[float, float], tuple[float, float]],
    second: tuple[tuple[float, float], tuple[float, float]],
    tol: float = 1e-6,
) -> tuple[float, float] | None:
    (x1, y1), (x2, y2) = first
    (x3, y3), (x4, y4) = second
    denominator = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denominator) <= tol:
        return None
    det1 = x1 * y2 - y1 * x2
    det2 = x3 * y4 - y3 * x4
    px = (det1 * (x3 - x4) - (x1 - x2) * det2) / denominator
    py = (det1 * (y3 - y4) - (y1 - y2) * det2) / denominator
    return (px, py)


def _build_trail_canvas_anchors(artifact: dict) -> list[dict[str, float | str]]:
    viewport = artifact.get("viewport") or {}
    background = viewport.get("background") or {}
    placement = background.get("placement") or {}
    placement_x = _safe_float(placement.get("x"), 0.0)
    placement_y = _safe_float(placement.get("y"), 0.0)
    placement_width = _safe_float(placement.get("width"), 0.0)
    placement_height = _safe_float(placement.get("height"), 0.0)
    source_width = _safe_float(background.get("sourceWidth"), _TRAIL_VIEW_SIZE[0])
    source_height = _safe_float(background.get("sourceHeight"), _TRAIL_VIEW_SIZE[1])
    if placement_width > 0 and placement_height > 0 and source_width > 0 and source_height > 0:
        scale_x = placement_width / source_width
        scale_y = placement_height / source_height
        anchors: list[dict[str, float | str]] = []
        for anchor in _TRAIL_ANCHORS:
            anchors.append(
                {
                    "label": str(anchor["label"]),
                    "x": placement_x + float(anchor["x"]) * scale_x,
                    "y": placement_y + float(anchor["y"]) * scale_y,
                    "radius": float(anchor["radius"]) * min(scale_x, scale_y),
                }
            )
        return anchors

    canvas_width = max(_safe_float(artifact.get("width"), _TRAIL_VIEW_SIZE[0]), 1.0)
    canvas_height = max(_safe_float(artifact.get("height"), _TRAIL_VIEW_SIZE[1]), 1.0)
    scale = min(canvas_width / _TRAIL_VIEW_SIZE[0], canvas_height / _TRAIL_VIEW_SIZE[1])
    offset_x = (canvas_width - _TRAIL_VIEW_SIZE[0] * scale) / 2.0
    offset_y = (canvas_height - _TRAIL_VIEW_SIZE[1] * scale) / 2.0
    anchors: list[dict[str, float | str]] = []
    for anchor in _TRAIL_ANCHORS:
        anchors.append(
            {
                "label": str(anchor["label"]),
                "x": offset_x + float(anchor["x"]) * scale,
                "y": offset_y + float(anchor["y"]) * scale,
                "radius": float(anchor["radius"]) * scale,
            }
        )
    return anchors


def _find_trail_anchor_index(
    point: tuple[float, float],
    anchors: list[dict[str, float | str]],
    stroke_size: float,
    *,
    padding: float = 8.0,
) -> int | None:
    for idx, anchor in enumerate(anchors):
        hit_radius = float(anchor["radius"]) + max(padding, stroke_size / 2.0)
        if _distance(point, (float(anchor["x"]), float(anchor["y"]))) <= hit_radius:
            return idx
    return None


def _point_inside_any_trail_anchor(
    point: tuple[float, float],
    anchors: list[dict[str, float | str]],
    *,
    padding: float = 4.0,
) -> bool:
    for anchor in anchors:
        if _distance(point, (float(anchor["x"]), float(anchor["y"]))) <= float(anchor["radius"]) + padding:
            return True
    return False


def _is_trail_crossing(
    first: tuple[tuple[float, float], tuple[float, float]],
    second: tuple[tuple[float, float], tuple[float, float]],
    anchors: list[dict[str, float | str]],
) -> bool:
    a, b = first
    c, d = second
    if min(_distance(a, c), _distance(a, d), _distance(b, c), _distance(b, d)) <= 1.5:
        return False

    intersection = _line_intersection_point(first, second)
    if intersection is None:
        return False

    if not (_on_segment(a, b, intersection, 1.0) and _on_segment(c, d, intersection, 1.0)):
        return False

    if _point_inside_any_trail_anchor(intersection, anchors):
        return False

    o1 = _orientation(a, b, c)
    o2 = _orientation(a, b, d)
    o3 = _orientation(c, d, a)
    o4 = _orientation(c, d, b)
    if abs(o1) <= 0.75 and abs(o2) <= 0.75 and abs(o3) <= 0.75 and abs(o4) <= 0.75:
        return False

    shared_endpoint = (
        _distance(intersection, a) <= 1.0
        or _distance(intersection, b) <= 1.0
        or _distance(intersection, c) <= 1.0
        or _distance(intersection, d) <= 1.0
    )
    if shared_endpoint:
        return False

    return _segments_intersect(first, second)


def _render_normalized_artifact(
    artifact: dict,
    canvas_width: int,
    canvas_height: int,
    padding: int = 16,
) -> tuple[Image.Image, list[StrokeInfo], tuple[float, float, float, float] | None]:
    strokes = _iter_strokes(artifact)
    bounds = _overall_pen_bounds([stroke for stroke in strokes if stroke.tool != "eraser"])
    image = Image.new("L", (canvas_width, canvas_height), 255)
    if not bounds:
        return image, [], None

    min_x, min_y, max_x, max_y = bounds
    source_width = max(max_x - min_x, 1.0)
    source_height = max(max_y - min_y, 1.0)
    available_width = max(canvas_width - padding * 2, 1)
    available_height = max(canvas_height - padding * 2, 1)
    scale = min(available_width / source_width, available_height / source_height)
    offset_x = padding + (available_width - source_width * scale) / 2.0
    offset_y = padding + (available_height - source_height * scale) / 2.0

    normalized_strokes: list[StrokeInfo] = []
    draw = ImageDraw.Draw(image)
    for stroke in strokes:
        normalized_points = [
            (
                offset_x + (point[0] - min_x) * scale,
                offset_y + (point[1] - min_y) * scale,
            )
            for point in stroke.points
        ]
        normalized_strokes.append(
            StrokeInfo(
                id=stroke.id,
                tool=stroke.tool,
                size=max(1.0, stroke.size * scale),
                points=normalized_points,
            )
        )
        fill = 255 if stroke.tool == "eraser" else 0
        width = max(1, int(round(max(1.0, stroke.size * scale))))
        if len(normalized_points) == 1:
            x, y = normalized_points[0]
            radius = width / 2.0
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=fill)
        else:
            draw.line(normalized_points, fill=fill, width=width, joint="curve")
    return image, normalized_strokes, bounds


def _binary_points(image: Image.Image, threshold: int = 220) -> set[tuple[int, int]]:
    pixels = image.load()
    width, height = image.size
    points = set()
    for y in range(height):
        for x in range(width):
            if pixels[x, y] < threshold:
                points.add((x, y))
    return points


def _count_components(points: set[tuple[int, int]]) -> int:
    remaining = set(points)
    count = 0
    while remaining:
        count += 1
        start = remaining.pop()
        stack = [start]
        while stack:
            x, y = stack.pop()
            for nx in (x - 1, x, x + 1):
                for ny in (y - 1, y, y + 1):
                    if (nx, ny) in remaining:
                        remaining.remove((nx, ny))
                        stack.append((nx, ny))
    return count


def _sample_segment_coverage(
    pixels: set[tuple[int, int]],
    segment: tuple[tuple[float, float], tuple[float, float]],
    tolerance: float = 9.0,
    samples: int = 24,
) -> float:
    (x1, y1), (x2, y2) = segment
    hits = 0
    for idx in range(samples):
        ratio = idx / max(samples - 1, 1)
        sample = (x1 + (x2 - x1) * ratio, y1 + (y2 - y1) * ratio)
        found = False
        for px in range(int(sample[0] - tolerance), int(sample[0] + tolerance) + 1):
            for py in range(int(sample[1] - tolerance), int(sample[1] + tolerance) + 1):
                if (px, py) in pixels and _distance(sample, (px, py)) <= tolerance:
                    found = True
                    break
            if found:
                break
        if found:
            hits += 1
    return hits / max(samples, 1)


def _point_segment_distance(
    point: tuple[float, float],
    segment: tuple[tuple[float, float], tuple[float, float]],
) -> float:
    (x1, y1), (x2, y2) = segment
    dx = x2 - x1
    dy = y2 - y1
    if abs(dx) < 1e-6 and abs(dy) < 1e-6:
        return _distance(point, (x1, y1))
    t = ((point[0] - x1) * dx + (point[1] - y1) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    projection = (x1 + t * dx, y1 + t * dy)
    return _distance(point, projection)


def _classify_segment_orientation(
    start: tuple[float, float],
    end: tuple[float, float],
) -> str:
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    angle = abs(math.degrees(math.atan2(dy, dx)))
    angle = min(angle, abs(180.0 - angle))
    if angle <= 20.0:
        return "horizontal"
    if angle >= 70.0:
        return "vertical"
    return "diagonal"


def _extract_polyline_runs(
    strokes: list[StrokeInfo],
    *,
    min_segment_length: float = 6.0,
) -> list[PolylineRun]:
    runs: list[PolylineRun] = []
    for stroke in strokes:
        if stroke.tool == "eraser":
            continue
        points = _simplify_points(stroke.points, min_distance=4.0)
        if len(points) < 2:
            continue
        current_orientation = None
        run_start = None
        run_end = None
        run_length = 0.0
        for idx in range(1, len(points)):
            start = points[idx - 1]
            end = points[idx]
            segment_length = _distance(start, end)
            if segment_length < min_segment_length:
                continue
            orientation = _classify_segment_orientation(start, end)
            if current_orientation is None:
                current_orientation = orientation
                run_start = start
                run_end = end
                run_length = segment_length
                continue
            if orientation == current_orientation:
                run_end = end
                run_length += segment_length
                continue
            runs.append(
                PolylineRun(
                    stroke_id=stroke.id,
                    orientation=current_orientation,
                    start=run_start,
                    end=run_end,
                    length=run_length,
                )
            )
            current_orientation = orientation
            run_start = start
            run_end = end
            run_length = segment_length
        if current_orientation is not None and run_start is not None and run_end is not None:
            runs.append(
                PolylineRun(
                    stroke_id=stroke.id,
                    orientation=current_orientation,
                    start=run_start,
                    end=run_end,
                    length=run_length,
                )
            )
    return runs


def _extract_stroke_primitives(
    strokes: list[StrokeInfo],
    *,
    min_length: float = 10.0,
) -> list[PolylineRun]:
    primitives: list[PolylineRun] = []
    for stroke in strokes:
        if stroke.tool == "eraser" or len(stroke.points) < 2:
            continue
        points = _simplify_points(stroke.points, min_distance=4.0)
        if len(points) < 2:
            continue
        start = points[0]
        end = points[-1]
        direct_length = _distance(start, end)
        path_length = _stroke_length(points)
        if max(direct_length, path_length) < min_length:
            continue
        primitives.append(
            PolylineRun(
                stroke_id=stroke.id,
                orientation=_classify_segment_orientation(start, end),
                start=start,
                end=end,
                length=max(direct_length, path_length),
            )
        )
    return primitives


def _parse_svg_points(raw: str) -> list[tuple[float, float]]:
    values = [item for item in raw.replace(",", " ").split() if item]
    points: list[tuple[float, float]] = []
    for idx in range(0, len(values) - 1, 2):
        points.append((_safe_float(values[idx]), _safe_float(values[idx + 1])))
    return points


def _strip_svg_tag(tag: str) -> str:
    return tag.split("}", 1)[-1]


def _parse_reference_segments(svg_path: Path) -> tuple[list[tuple[tuple[float, float], tuple[float, float]]], tuple[float, float]]:
    root = ET.fromstring(svg_path.read_text(encoding="utf-8"))
    view_box = root.attrib.get("viewBox", "").split()
    if len(view_box) == 4:
        _, _, width, height = view_box
        view_size = (_safe_float(width, 1.0), _safe_float(height, 1.0))
    else:
        view_size = (_safe_float(root.attrib.get("width"), 1.0), _safe_float(root.attrib.get("height"), 1.0))

    segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for node in root.iter():
        tag = _strip_svg_tag(node.tag)
        if tag == "line":
            segments.append(
                (
                    (_safe_float(node.attrib.get("x1")), _safe_float(node.attrib.get("y1"))),
                    (_safe_float(node.attrib.get("x2")), _safe_float(node.attrib.get("y2"))),
                )
            )
        elif tag in {"polyline", "polygon"}:
            points = _parse_svg_points(node.attrib.get("points", ""))
            for idx in range(1, len(points)):
                segments.append((points[idx - 1], points[idx]))
            if tag == "polygon" and len(points) > 2:
                segments.append((points[-1], points[0]))
    return segments, view_size


def _render_reference_segments(
    segments: list[tuple[tuple[float, float], tuple[float, float]]],
    view_size: tuple[float, float],
    canvas_width: int,
    canvas_height: int,
    padding: int = 16,
) -> tuple[Image.Image, list[tuple[tuple[float, float], tuple[float, float]]]]:
    image = Image.new("L", (canvas_width, canvas_height), 255)
    draw = ImageDraw.Draw(image)
    width, height = max(view_size[0], 1.0), max(view_size[1], 1.0)
    available_width = max(canvas_width - padding * 2, 1)
    available_height = max(canvas_height - padding * 2, 1)
    scale = min(available_width / width, available_height / height)
    offset_x = padding + (available_width - width * scale) / 2.0
    offset_y = padding + (available_height - height * scale) / 2.0

    normalized_segments = []
    for start, end in segments:
        normalized = (
            (offset_x + start[0] * scale, offset_y + start[1] * scale),
            (offset_x + end[0] * scale, offset_y + end[1] * scale),
        )
        normalized_segments.append(normalized)
        draw.line(normalized, fill=0, width=5)
    return image, normalized_segments


def _score_trail_making(result: dict) -> dict:
    artifact = result.get("drawingArtifact") or {}
    strokes = _iter_pen_strokes(artifact)
    anchors = _build_trail_canvas_anchors(artifact)
    visited_labels: list[str] = []
    visited_indices: list[int] = []

    for stroke in strokes:
        points = _simplify_points(stroke.points, min_distance=2.0)
        for point in points:
            matched_index = _find_trail_anchor_index(point, anchors, stroke.size)
            if matched_index is None:
                continue
            if visited_indices and visited_indices[-1] == matched_index:
                continue
            visited_indices.append(matched_index)
            visited_labels.append(str(anchors[matched_index]["label"]))

    segments = []
    for stroke in strokes:
        points = _simplify_points(stroke.points)
        for idx in range(1, len(points)):
            if _distance(points[idx - 1], points[idx]) >= 1.5:
                segments.append((points[idx - 1], points[idx]))

    has_crossing = False
    for left_idx, left_segment in enumerate(segments):
        for right_idx in range(left_idx + 2, len(segments)):
            if right_idx == left_idx + 1:
                continue
            if _is_trail_crossing(left_segment, segments[right_idx], anchors):
                has_crossing = True
                break
        if has_crossing:
            break

    completed_expected_path = visited_labels[: len(_TRAIL_EXPECTED_SEQUENCE)] == _TRAIL_EXPECTED_SEQUENCE
    returned_to_start = (
        completed_expected_path
        and len(visited_labels) > len(_TRAIL_EXPECTED_SEQUENCE)
        and visited_labels[len(_TRAIL_EXPECTED_SEQUENCE)] == _TRAIL_EXPECTED_SEQUENCE[0]
    )
    sequence_is_exact = visited_labels == _TRAIL_EXPECTED_SEQUENCE
    score = 1 if sequence_is_exact and not has_crossing and not returned_to_start else 0

    return {
        **result,
        "score": score,
        "maxScore": 1,
        "scoringVersion": "moca-8.3-drawing-v1",
        "scoring": {
            "task": _TRAIL_TASK_ID,
            "sequence": visited_labels,
            "expectedSequence": _TRAIL_EXPECTED_SEQUENCE,
            "completedExpectedPath": completed_expected_path,
            "sequenceIsExact": sequence_is_exact,
            "hasCrossing": has_crossing,
            "returnedToStart": returned_to_start,
            "score": score,
            "manualReviewRecommended": not sequence_is_exact or has_crossing,
        },
    }


def _score_bed_copy(result: dict) -> dict:
    artifact = result.get("drawingArtifact") or {}
    reference_path = ASSESSMENT_BANKS_DIR / _MOCA_BATTERY / "assets" / "images" / "1-2.svg"
    if not reference_path.exists():
        return {
            **result,
            "score": 0,
            "maxScore": 1,
            "scoringVersion": "moca-8.3-drawing-v1",
            "scoring": {
                "task": _BED_TASK_ID,
                "error": "missing_reference_svg",
                "manualReviewRecommended": True,
            },
        }

    user_image, normalized_strokes, bounds = _render_normalized_artifact(artifact, 340, 220)
    user_pixels = _binary_points(user_image)
    reference_segments, view_size = _parse_reference_segments(reference_path)
    reference_image, normalized_segments = _render_reference_segments(reference_segments, view_size, 340, 220)
    reference_pixels = _binary_points(reference_image)

    if not user_pixels or not reference_pixels or not bounds:
        return {
            **result,
            "score": 0,
            "maxScore": 1,
            "scoringVersion": "moca-8.3-drawing-v1",
            "scoring": {
                "task": _BED_TASK_ID,
                "error": "empty_drawing",
                "manualReviewRecommended": True,
            },
        }

    overlap = len(user_pixels & reference_pixels)
    recall = overlap / max(len(reference_pixels), 1)
    components = _count_components(user_pixels)
    source_width = max(bounds[2] - bounds[0], 1.0)
    source_height = max(bounds[3] - bounds[1], 1.0)
    aspect_ratio = source_width / source_height
    reference_aspect_ratio = max(view_size[0], 1.0) / max(view_size[1], 1.0)

    segment_coverages = []
    diagonal_coverages = []
    horizontal_coverages = []
    vertical_coverages = []
    for segment in normalized_segments:
        coverage = _sample_segment_coverage(user_pixels, segment, tolerance=14.0, samples=28)
        segment_coverages.append(coverage)
        dx = abs(segment[1][0] - segment[0][0])
        dy = abs(segment[1][1] - segment[0][1])
        if dx <= 8:
            vertical_coverages.append(coverage)
        elif dy <= 8:
            horizontal_coverages.append(coverage)
        else:
            diagonal_coverages.append(coverage)

    runs = _extract_polyline_runs(normalized_strokes, min_segment_length=8.0)
    primitives = _extract_stroke_primitives(normalized_strokes, min_length=12.0)
    line_features = [*runs, *primitives]
    drawing_width = max(max(point[0] for point in user_pixels) - min(point[0] for point in user_pixels), 1)
    drawing_height = max(max(point[1] for point in user_pixels) - min(point[1] for point in user_pixels), 1)
    midpoint_y = (min(point[1] for point in user_pixels) + max(point[1] for point in user_pixels)) / 2.0
    midpoint_x = (min(point[0] for point in user_pixels) + max(point[0] for point in user_pixels)) / 2.0

    horizontal_runs = [run for run in line_features if run.orientation == "horizontal" and run.length >= drawing_width * 0.08]
    vertical_runs = [run for run in line_features if run.orientation == "vertical" and run.length >= drawing_height * 0.14]
    diagonal_runs = [run for run in line_features if run.orientation == "diagonal" and run.length >= drawing_height * 0.14]

    top_horizontal = any(_midpoint(run.start, run.end)[1] <= midpoint_y for run in horizontal_runs)
    lower_horizontal = any(_midpoint(run.start, run.end)[1] > midpoint_y for run in horizontal_runs)
    left_vertical = any(_midpoint(run.start, run.end)[0] < midpoint_x for run in vertical_runs)
    right_vertical = any(_midpoint(run.start, run.end)[0] >= midpoint_x for run in vertical_runs)
    is_3d = len(diagonal_runs) >= 2
    all_edges_present = (
        len(horizontal_runs) >= 2
        and len(vertical_runs) >= 3
        and len(diagonal_runs) >= 2
        and top_horizontal
        and lower_horizontal
        and left_vertical
        and right_vertical
    )
    connected = components <= 3 and (len(horizontal_runs) + len(vertical_runs) + len(diagonal_runs)) >= 5
    extra_point_ratio = 0.0
    if user_pixels:
        far_points = 0
        for point in user_pixels:
            if min(_point_segment_distance(point, segment) for segment in normalized_segments) > 18.0:
                far_points += 1
        extra_point_ratio = far_points / max(len(user_pixels), 1)
    no_extra_lines = extra_point_ratio <= 0.42
    aspect_ratio_relative = aspect_ratio / max(reference_aspect_ratio, 0.001)
    parallel_and_proportionate = 0.55 <= aspect_ratio_relative <= 1.9
    score = 1 if all((is_3d, all_edges_present, connected, no_extra_lines, parallel_and_proportionate)) else 0

    return {
        **result,
        "score": score,
        "maxScore": 1,
        "scoringVersion": "moca-8.3-drawing-v1",
        "scoring": {
            "task": _BED_TASK_ID,
            "criteria": {
                "is3D": is_3d,
                "allEdgesPresent": all_edges_present,
                "connectedOrSmallGap": connected,
                "noExtraLines": no_extra_lines,
                "parallelAndProportionate": parallel_and_proportionate,
            },
            "metrics": {
                "referenceCoverage": round(recall, 3),
                "connectedComponents": components,
                "segmentCoverage": [round(item, 3) for item in segment_coverages],
                "extraPointRatio": round(extra_point_ratio, 3),
                "sourceAspectRatio": round(aspect_ratio, 3),
                "referenceAspectRatio": round(reference_aspect_ratio, 3),
                "aspectRatioRelative": round(aspect_ratio_relative, 3),
                "horizontalRunCount": len(horizontal_runs),
                "verticalRunCount": len(vertical_runs),
                "diagonalRunCount": len(diagonal_runs),
            },
            "score": score,
            "manualReviewRecommended": score == 0,
        },
    }


def _select_clock_outline(normalized_strokes: list[StrokeInfo], center_hint: tuple[float, float]) -> StrokeInfo | None:
    best: StrokeInfo | None = None
    best_score = -1.0
    for stroke in normalized_strokes:
        if stroke.tool == "eraser" or len(stroke.points) < 6:
            continue
        min_x, min_y, max_x, max_y = _stroke_bounds(stroke.points)
        width = max_x - min_x
        height = max_y - min_y
        area = width * height
        start_end_gap = _distance(stroke.points[0], stroke.points[-1])
        center_distance = _distance(((min_x + max_x) / 2.0, (min_y + max_y) / 2.0), center_hint)
        score = area - start_end_gap * 25.0 - center_distance * 2.0
        if score > best_score:
            best = stroke
            best_score = score
    return best


def _select_clock_hands(
    normalized_strokes: list[StrokeInfo],
    center: tuple[float, float],
    excluded_ids: set[str],
    radius: float,
) -> list[dict]:
    candidates = []
    near_center_threshold = max(26.0, radius * 0.38)
    far_tip_threshold = max(28.0, radius * 0.3)
    for stroke in normalized_strokes:
        if stroke.tool == "eraser" or stroke.id in excluded_ids or len(stroke.points) < 2:
            continue
        points = _simplify_points(stroke.points, min_distance=6.0)
        distances = [_distance(point, center) for point in points]
        if not distances or min(distances) > near_center_threshold:
            continue
        stroke_candidates: list[tuple[tuple[float, float], float]] = []

        endpoints = [points[0], points[-1]]
        for endpoint in endpoints:
            endpoint_distance = _distance(endpoint, center)
            if endpoint_distance >= far_tip_threshold:
                stroke_candidates.append((endpoint, endpoint_distance))

        for idx in range(1, len(points) - 1):
            current_distance = distances[idx]
            if current_distance < far_tip_threshold:
                continue
            if current_distance < distances[idx - 1] or current_distance < distances[idx + 1]:
                continue
            if current_distance < max(distances[idx - 1], distances[idx + 1]) + 6.0:
                continue
            stroke_candidates.append((points[idx], current_distance))

        deduped: list[tuple[tuple[float, float], float]] = []
        for tip, tip_distance in sorted(stroke_candidates, key=lambda item: item[1], reverse=True):
            if any(_distance(tip, existing_tip) <= 18.0 for existing_tip, _ in deduped):
                continue
            deduped.append((tip, tip_distance))

        for tip, tip_distance in deduped[:3]:
            candidates.append(
                {
                    "strokeId": stroke.id,
                    "length": tip_distance,
                    "tip": tip,
                    "nearDistance": 0.0,
                    "angle": _clock_angle(center, tip),
                }
            )
    candidates.sort(key=lambda item: item["length"], reverse=True)
    return candidates[:6]


def _score_clock(result: dict) -> dict:
    artifact = result.get("drawingArtifact") or {}
    normalized_image, normalized_strokes, bounds = _render_normalized_artifact(artifact, 320, 320)
    pixels = _binary_points(normalized_image)
    if not pixels or not bounds:
        return {
            **result,
            "score": 0,
            "maxScore": 3,
            "scoringVersion": "moca-8.3-drawing-v1",
            "scoring": {
                "task": _CLOCK_TASK_ID,
                "error": "empty_drawing",
                "manualReviewRecommended": True,
            },
        }

    center_hint = (160.0, 160.0)
    outline_stroke = _select_clock_outline(normalized_strokes, center_hint)
    bbox = _stroke_bounds(outline_stroke.points) if outline_stroke else _stroke_bounds([point for stroke in normalized_strokes for point in stroke.points])
    min_x, min_y, max_x, max_y = bbox
    outline_center = ((min_x + max_x) / 2.0, (min_y + max_y) / 2.0)
    radius = max((max_x - min_x), (max_y - min_y)) / 2.0
    aspect_ratio = (max_x - min_x) / max(max_y - min_y, 1.0)

    outline_ring_hits = 0
    ring_samples = 24
    for idx in range(ring_samples):
        angle = (math.pi * 2.0 * idx) / ring_samples
        sample = (
            outline_center[0] + math.cos(angle) * radius * 0.92,
            outline_center[1] + math.sin(angle) * radius * 0.92,
        )
        if any(
            (px, py) in pixels and _distance(sample, (px, py)) <= 12.0
            for px in range(int(sample[0] - 12), int(sample[0] + 13))
            for py in range(int(sample[1] - 12), int(sample[1] + 13))
        ):
            outline_ring_hits += 1
    outline_score = 1 if outline_stroke and 0.72 <= aspect_ratio <= 1.28 and outline_ring_hits >= 16 else 0

    excluded_ids = {outline_stroke.id} if outline_stroke else set()
    hand_candidates = _select_clock_hands(normalized_strokes, outline_center, excluded_ids, radius)
    hands_score = 0
    hands_detail = {
        "detectedHandCount": len(hand_candidates),
        "candidates": [
            {
                "strokeId": item["strokeId"],
                "length": round(item["length"], 1),
                "angle": round(item["angle"], 1),
            }
            for item in hand_candidates
        ],
    }
    selected_hand_ids: set[str] = set()
    if len(hand_candidates) >= 2:
        best_pair = None
        best_error = None
        for idx in range(len(hand_candidates)):
            for jdx in range(idx + 1, len(hand_candidates)):
                first = hand_candidates[idx]
                second = hand_candidates[jdx]
                pair_a = _angle_error(first["angle"], 30.0) + _angle_error(second["angle"], 302.5)
                pair_b = _angle_error(first["angle"], 302.5) + _angle_error(second["angle"], 30.0)
                total_error = min(pair_a, pair_b)
                if best_error is None or total_error < best_error:
                    best_error = total_error
                    best_pair = (first, second, pair_a <= pair_b)
        if best_pair:
            first, second, first_is_minute = best_pair
            minute = first if first_is_minute else second
            hour = second if first_is_minute else first
            minute_error = _angle_error(minute["angle"], 30.0)
            hour_error = _angle_error(hour["angle"], 302.5)
            selected_hand_ids = {minute["strokeId"], hour["strokeId"]}
            hands_detail.update(
                {
                    "minuteHandAngle": round(minute["angle"], 1),
                    "hourHandAngle": round(hour["angle"], 1),
                    "minuteHandLength": round(minute["length"], 1),
                    "hourHandLength": round(hour["length"], 1),
                    "minuteHandError": round(minute_error, 1),
                    "hourHandError": round(hour_error, 1),
                }
            )
            if minute_error <= 28.0 and hour_error <= 35.0 and minute["length"] > hour["length"] * 1.1:
                hands_score = 1

    digit_strokes = []
    for stroke in normalized_strokes:
        if stroke.tool == "eraser" or stroke.id in selected_hand_ids or (outline_stroke and stroke.id == outline_stroke.id):
            continue
        stroke_bbox = _stroke_bounds(stroke.points)
        stroke_center = ((stroke_bbox[0] + stroke_bbox[2]) / 2.0, (stroke_bbox[1] + stroke_bbox[3]) / 2.0)
        center_distance = _distance(stroke_center, outline_center)
        if radius * 0.42 <= center_distance <= radius * 1.18:
            digit_strokes.append((stroke, stroke_center))

    occupied_sectors = set()
    for _stroke, stroke_center in digit_strokes:
        sector = int((_clock_angle(outline_center, stroke_center) + 15.0) // 30.0) % 12
        occupied_sectors.add(sector)
    numbers_score = 1 if len(digit_strokes) >= 8 and len(occupied_sectors) >= 10 else 0

    return {
        **result,
        "score": outline_score + numbers_score + hands_score,
        "maxScore": 3,
        "scoringVersion": "moca-8.3-drawing-v1",
        "scoring": {
            "task": _CLOCK_TASK_ID,
            "outlineScore": outline_score,
            "numbersScore": numbers_score,
            "handsScore": hands_score,
            "outline": {
                "aspectRatio": round(aspect_ratio, 3),
                "ringHits": outline_ring_hits,
                "ringSamples": ring_samples,
                "center": {
                    "x": round(outline_center[0], 2),
                    "y": round(outline_center[1], 2),
                },
                "radius": round(radius, 2),
            },
            "numbers": {
                "strokeCount": len(digit_strokes),
                "occupiedSectors": sorted(occupied_sectors),
                "occupiedSectorCount": len(occupied_sectors),
            },
            "hands": hands_detail,
            "manualReviewRecommended": (outline_score + numbers_score + hands_score) < 3,
        },
    }


def score_moca_drawing_result(stage: int, result: dict) -> dict:
    task_id = str(result.get("taskId") or "")
    if stage == 1 or task_id == _TRAIL_TASK_ID:
        return _score_trail_making(result)
    if stage == 2 or task_id == _BED_TASK_ID:
        return _score_bed_copy(result)
    if stage == 3 or task_id == _CLOCK_TASK_ID:
        return _score_clock(result)
    return result


def build_moca_drawing_report(ad_test: dict) -> dict:
    results = ad_test.get("results") or {}
    track_a = results.get("trackA") or {}

    stage1 = ((track_a.get("1") or {}).get("result") or {})
    stage2 = ((track_a.get("2") or {}).get("result") or {})
    stage3 = ((track_a.get("3") or {}).get("result") or {})

    trail_score = int(stage1.get("score") or 0)
    bed_score = int(stage2.get("score") or 0)
    clock_scoring = stage3.get("scoring") or {}
    clock_outline = int(clock_scoring.get("outlineScore") or 0)
    clock_numbers = int(clock_scoring.get("numbersScore") or 0)
    clock_hands = int(clock_scoring.get("handsScore") or 0)
    observed_total = trail_score + bed_score + clock_outline + clock_numbers + clock_hands
    completed = [
        stage
        for stage in ("1", "2", "3")
        if ((track_a.get(stage) or {}).get("result") or {}).get("responseKind") == "drawing"
    ]

    flags = []
    if trail_score == 0 and stage1:
        flags.append("交替连线未达到给分条件")
    if bed_score == 0 and stage2:
        flags.append("床图复制未达到给分条件")
    if stage3:
        if clock_outline == 0:
            flags.append("钟表轮廓未达到给分条件")
        if clock_numbers == 0:
            flags.append("钟表数字未达到给分条件")
        if clock_hands == 0:
            flags.append("钟表指针未达到给分条件")

    return {
        "riskLevel": None,
        "completedStageCount": len(completed),
        "flags": flags,
        "summary": "已完成 MoCA 8.3 前三题视结构/执行功能自动评分。" if completed else "尚未采集 MoCA 绘图作答。",
        "generatedBy": "moca_drawing_rule_based_v1",
        "battery": _MOCA_BATTERY,
        "confidence": 0.65 if completed else None,
        "scale": {
            "mocaPartial": {
                "domainScores": {
                    "trail_making_1": trail_score,
                    "bed_copy_1": bed_score,
                    "clock_outline_1": clock_outline,
                    "clock_numbers_1": clock_numbers,
                    "clock_hands_1": clock_hands,
                },
                "observedVisuospatialExecutive_5": observed_total,
                "observedVisuospatialExecutiveMax_5": 5,
                "isPartialMoCA": True,
                "note": "当前系统仅实现 MoCA 8.3 前三题自动评分，未形成完整 30 分总分。",
            }
        },
    }
