#!/usr/bin/env python3
"""Turn an OpenStreetMap export of the PolyU campus into web/assets/polyu-campus.json.

    python3 tools/build_campus_model.py --print-query > campus.overpassql
    curl --data-urlencode data@campus.overpassql https://overpass-api.de/api/interpreter -o osm.json
    python3 tools/build_campus_model.py osm.json web/assets/polyu-campus.json

Coordinates become metres around the main campus (x east, z south). Map data
(c) OpenStreetMap contributors, available under the Open Database License (ODbL 1.0).
"""

import argparse
import heapq
import json
import math
import re
import sys
from datetime import date

BBOX = "22.2995,114.1735,22.3100,114.1850"
QUERY = f"""[out:json][timeout:90];
(
  way["amenity"="university"]({BBOX});
  relation["amenity"="university"]({BBOX});
  way["building"]({BBOX});
  relation["building"]({BBOX});
  way["building:part"]({BBOX});
  way["leisure"~"^(pitch|track|park|garden|sports_centre|playground|swimming_pool)$"]({BBOX});
  way["landuse"~"^(grass|recreation_ground|railway)$"]({BBOX});
  way["natural"~"^(water|wood|scrub|tree_row)$"]({BBOX});
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link|secondary_link|service|pedestrian|footway)$"]({BBOX});
  way["railway"~"^(rail|platform)$"]({BBOX});
  way["man_made"="bridge"]({BBOX});
  node["natural"="tree"]({BBOX});
);
out body geom;
"""

LAT0, LON0 = 22.30437, 114.17945          # centre of the main Hung Hom campus
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110574
CAMPUS_WAYS = (40271698, 322833248)       # main campus and the Block Z site
# At 17 Science Museum Road the university complex is outside the main campus boundary.
# OSM way 121554924 marks the entire hotel site; these four ways are its built volumes.
HOTEL_ICON_PARTS = {
    186997755: "tower",
    236028367: "residence",  # University House
    236028374: "terrace",
    236028379: "podium",
}
CENTER = (0.0, -40.0)                     # middle of the diorama in local metres
RADIUS = 520.0
CAMPUS_LEVEL, CITY_LEVEL = 4.0, 3.2

# Heights OpenStreetMap does not record yet; marked as estimates in the output.
ESTIMATED_LEVELS = {"Y": 12, "Z": 12, "X": 4, "N": 3, "House of Innovation": 2, "GH Podium Annexe": 2}
CITY_DEFAULT_LEVELS = {"apartments": 26, "residential": 22, "hotel": 20, "commercial": 10, "office": 14,
                       "hospital": 8, "school": 6, "college": 6, "university": 6, "train_station": 3,
                       "service": 1, "construction": 1, "roof": 1, "kiosk": 1}
ROAD_WIDTH = {"motorway": 16, "trunk": 14, "primary": 12, "secondary": 10, "tertiary": 8,
              "unclassified": 6, "residential": 6, "motorway_link": 6, "trunk_link": 6,
              "primary_link": 6, "secondary_link": 6, "pedestrian": 5}
AREA_KIND = {("leisure", "pitch"): "pitch", ("leisure", "track"): "track", ("leisure", "swimming_pool"): "pool",
             ("leisure", "park"): "park", ("leisure", "garden"): "park", ("leisure", "playground"): "park",
             ("landuse", "grass"): "grass", ("landuse", "recreation_ground"): "grass",
             ("natural", "wood"): "wood", ("natural", "scrub"): "wood", ("natural", "water"): "water",
             ("landuse", "railway"): "rail", ("railway", "platform"): "platform"}
# Simplified Chinese for the characters used in campus names (OSM keeps Hong Kong's traditional script).
SIMPLIFIED = dict(zip("誠樓棟剛圖書館溫黃鄧潔儷環學薈賽馬會綜藝業陳麗張講廳偉匯葉傑繼鮑瑩愛華廠聯鍾樹屬呂體鴻創臺場運動東車鐵線紅灣區廣",
                      "诚楼栋刚图书馆温黄邓洁俪环学荟赛马会综艺业陈丽张讲厅伟汇叶杰继鲍莹爱华厂联钟树属吕体鸿创台场运动东车铁线红湾区广"))


NAME_FIXES = {"Ho lu Kwong Building": "Ho Iu Kwong Building"}  # OSM typo: 何耀光 is "Iu"


def number(value):
    match = re.search(r"-?\d+(?:\.\d+)?", str(value or ""))
    return float(match.group()) if match else None


def local(point):
    return (round((point["lon"] - LON0) * KX, 1), round((LAT0 - point["lat"]) * KZ, 1))


def signed_area(ring):  # positive when counter-clockwise on the map (x east, north up)
    return sum(x1 * -z2 - x2 * -z1 for (x1, z1), (x2, z2) in zip(ring, ring[1:] + ring[:1])) / 2


def simplify(points, closed, tolerance=0.2):
    out = []
    for point in points:
        if not out or math.dist(point, out[-1]) > 0.35:
            out.append(point)
    if closed and len(out) > 1 and math.dist(out[0], out[-1]) <= 0.35:
        out.pop()
    changed = True
    while changed and len(out) > (3 if closed else 2):
        changed = False
        for i in range(len(out) if closed else len(out) - 1):
            if not closed and i == 0:
                continue
            a, b, c = out[i - 1], out[i], out[(i + 1) % len(out)]
            base = math.dist(a, c)
            if base and abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / base < tolerance:
                out.pop(i)
                changed = True
                break
    return out


def join_rings(segments):
    """Close relation member ways into rings by matching their end points."""
    pending = [list(segment) for segment in segments if len(segment) >= 2]
    rings = []
    while pending:
        ring = pending.pop(0)
        grown = True
        while ring[0] != ring[-1] and grown:
            grown = False
            for index, segment in enumerate(pending):
                if segment[0] == ring[-1]:
                    ring += segment[1:]
                elif segment[-1] == ring[-1]:
                    ring += segment[-2::-1]
                elif segment[-1] == ring[0]:
                    ring = segment[:-1] + ring
                elif segment[0] == ring[0]:
                    ring = segment[::-1][:-1] + ring
                else:
                    continue
                pending.pop(index)
                grown = True
                break
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append(ring[:-1])
    return rings


def polygon(element):
    """Outer and inner rings in local metres, outer counter-clockwise and holes clockwise."""
    if element["type"] == "way":
        outers, inners = [[(p["lat"], p["lon"]) for p in element.get("geometry", []) if p]], []
    else:
        members = [m for m in element.get("members", []) if m.get("type") == "way" and m.get("geometry")]
        coords = lambda m: [(p["lat"], p["lon"]) for p in m["geometry"] if p]
        outers = join_rings(coords(m) for m in members if m.get("role") != "inner")
        inners = join_rings(coords(m) for m in members if m.get("role") == "inner")
    rings = []
    for group, outer in ((outers, True), (inners, False)):
        for raw in group:
            ring = simplify([local({"lat": lat, "lon": lon}) for lat, lon in raw], True)
            if len(ring) < 3 or abs(signed_area(ring)) < 1:
                continue
            if (signed_area(ring) > 0) != outer:
                ring.reverse()
            rings.append(ring)
    rings.sort(key=lambda ring: signed_area(ring) <= 0)  # outer rings first
    return rings


def centroid(ring):
    return (sum(x for x, _ in ring) / len(ring), sum(z for _, z in ring) / len(ring))


def inside(point, ring):
    x, z = point
    hit = False
    for (x1, z1), (x2, z2) in zip(ring, ring[-1:] + ring[:-1]):
        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
            hit = not hit
    return hit


def flat(ring):
    return [value for point in ring for value in point]


def clip_line(points, center, radius):
    """Split a polyline into the pieces that lie inside the diorama disc."""
    def crossings(a, b):
        (ax, az), (bx, bz), (cx, cz) = a, b, center
        dx, dz = bx - ax, bz - az
        fa = dx * dx + dz * dz
        if not fa:
            return []
        fb = 2 * (dx * (ax - cx) + dz * (az - cz))
        fc = (ax - cx) ** 2 + (az - cz) ** 2 - radius * radius
        disc = fb * fb - 4 * fa * fc
        if disc <= 0:
            return []
        root = math.sqrt(disc)
        return [(round(ax + dx * t, 1), round(az + dz * t, 1))
                for t in sorted(((-fb - root) / (2 * fa), (-fb + root) / (2 * fa))) if 0 < t < 1]

    pieces, current = [], []
    for a, b in zip(points, points[1:]):
        stops = [a, *crossings(a, b), b]
        for p, q in zip(stops, stops[1:]):
            if math.dist(((p[0] + q[0]) / 2, (p[1] + q[1]) / 2), center) <= radius:
                current = current or [p]
                current.append(q)
            else:
                if len(current) > 1:
                    pieces.append(current)
                current = []
    if len(current) > 1:
        pieces.append(current)
    return pieces


def deck_height(tags):
    """Height of a road deck from its OSM tags: 6.5 m a layer for bridges and flyovers, 0 on the ground."""
    layer = number(tags.get("layer")) or 0
    return max(1, layer) * 6.5 if tags.get("bridge") in ("yes", "viaduct") or layer > 0 else 0


STREET, GRADE = 0.6, 0.08  # street level the roads are drawn at; steepest slope of a ramp


def deck_profile(road_ways):
    """Deck height along every raised road. Each deck keeps its layer's height, but slopes at about
    8% down to where the network meets the street (so a slip road comes down to the road it joins)
    and up to a taller deck it meets. Returns, per raised way, a function from a point on it to height."""
    top, links, routes = {}, {}, {}
    for way in road_ways:
        height = deck_height(way["tags"])
        if not height:
            continue
        nodes = [(node, local(point)) for node, point in zip(way.get("nodes", []), way.get("geometry", [])) if point]
        routes[way["id"]] = nodes
        for node, _ in nodes:
            top[node] = max(top.get(node, 0), height)
        for (a, pa), (b, pb) in zip(nodes, nodes[1:]):
            links.setdefault(a, []).append((b, math.dist(pa, pb)))
            links.setdefault(b, []).append((a, math.dist(pa, pb)))
    street = {node for way in road_ways if not deck_height(way["tags"]) for node in way.get("nodes", []) if node in top}

    down = {node: 0.0 for node in street}  # distance to the street along raised roads
    queue = [(0.0, node) for node in street]
    while queue:
        run, node = heapq.heappop(queue)
        if run > down[node]:
            continue
        for other, length in links.get(node, []):
            if run + length < down.get(other, math.inf):
                down[other] = run + length
                heapq.heappush(queue, (run + length, other))
    up = dict(top)  # the height a node must climb to for the tallest deck it leads to
    queue = [(-height, node) for node, height in up.items()]
    heapq.heapify(queue)
    while queue:
        height, node = heapq.heappop(queue)
        if -height < up[node]:
            continue
        for other, length in links.get(node, []):
            if -height - GRADE * length > up[other]:
                up[other] = -height - GRADE * length
                heapq.heappush(queue, (-up[other], other))

    profiles = {}
    for way_id, nodes in routes.items():
        runs = [0.0]
        for (_, a), (_, b) in zip(nodes, nodes[1:]):
            runs.append(runs[-1] + math.dist(a, b))

        def height_at(point, nodes=nodes, runs=runs):
            best = None
            for i in range(1, len(nodes)):
                (ax, az), (bx, bz) = nodes[i - 1][1], nodes[i][1]
                dx, dz = bx - ax, bz - az
                length = math.hypot(dx, dz)
                t = 0.0 if not length else max(0.0, min(1.0, ((point[0] - ax) * dx + (point[1] - az) * dz) / length ** 2))
                gap = math.hypot(point[0] - ax - dx * t, point[1] - az - dz * t)
                if best is None or gap < best[0]:
                    best = (gap, i, t * length, (1 - t) * length)
            _, i, a, b = best
            p, q = nodes[i - 1][0], nodes[i][0]
            climb = max(up[p] - GRADE * a, up[q] - GRADE * b)
            reach = min(down.get(p, math.inf) + a, down.get(q, math.inf) + b)
            return min(climb, STREET + GRADE * reach)

        profiles[way_id] = height_at
    return profiles


def densify(points, height_at, tolerance=0.15, depth=4):
    """Add midpoints where a deck's slope bends between two points, so straight segments carry it."""
    out = [points[0]]
    for a, b in zip(points, points[1:]):
        def split(a, b, level):
            mid = (round((a[0] + b[0]) / 2, 1), round((a[1] + b[1]) / 2, 1))
            if level and math.dist(a, b) > 6 and abs(height_at(mid) - (height_at(a) + height_at(b)) / 2) > tolerance:
                return split(a, mid, level - 1) + split(mid, b, level - 1)[1:]
            return [a, b]
        out += split(a, b, depth)[1:]
    return out


def campus_kind(tags, name_en):
    ref = tags.get("ref", "")
    if name_en.startswith("Core "):
        return "core"
    if ref == "M":
        return "tower"
    if ref == "V":
        return "itower"
    if ref == "L":
        return "library"
    if "Global Student Hub" in name_en or "House of Innovation" in name_en:
        return "glass"
    if "Auditorium" in name_en:
        return "hall"
    return "brick"


def build(osm):
    elements = osm["elements"]
    university = next(e for e in elements if e["type"] == "relation" and e.get("tags", {}).get("amenity") == "university"
                      and e["tags"].get("wikidata") == "Q1187271")
    campus_rings = [simplify([local(p) for p in m["geometry"] if p], True)
                    for m in university["members"] if m["ref"] in CAMPUS_WAYS]

    buildings, parts = [], []
    for element in elements:
        tags = element.get("tags", {})
        if "building" not in tags and "building:part" not in tags:
            continue
        rings = polygon(element)
        if not rings:
            continue
        middle = centroid(rings[0])
        if math.dist(middle, CENTER) > RADIUS:
            continue
        campus = any(inside(middle, ring) for ring in campus_rings)
        record = {"element": element, "tags": tags, "rings": rings, "middle": middle, "campus": campus,
                  "part": "building:part" in tags and "building" not in tags}
        (parts if record["part"] else buildings).append(record)

    # Simple 3D Buildings: an outline whose parts start at the ground is drawn through its parts.
    area = lambda record: abs(signed_area(record["rings"][0]))
    grounded = lambda tags: not number(tags.get("min_height")) and not number(tags.get("building:min_level"))
    for part in parts:
        hosts = [b for b in buildings if inside(part["middle"], b["rings"][0])]
        if hosts:
            named = [b for b in hosts if b["tags"].get("name")]
            part["host"] = min(named or hosts, key=area)
            if grounded(part["tags"]):
                part["host"]["ground_parts"] = part["host"].get("ground_parts", 0) + area(part)
    for record in buildings:  # only when the parts really replace the outline (OSM mapping can be partial)
        record["suppressed"] = record.get("ground_parts", 0) >= 0.6 * area(record)
    named_campus = [b for b in buildings if b["campus"] and b["tags"].get("name")]
    for record in buildings + parts:  # unnamed campus volumes belong to the named building around them
        if record["campus"] and not record["tags"].get("name") and not record.get("host", {}).get("tags", {}).get("name"):
            hosts = [b for b in named_campus if b is not record and inside(record["middle"], b["rings"][0])]
            if hosts:
                record["host"] = min(hosts, key=area)

    used_ids, campus_out, city_out = set(), [], []
    for record in buildings + parts:
        if record.get("suppressed"):
            continue
        host = record.get("host")
        if (record["part"] and host and not host.get("suppressed") and grounded(record["tags"])
                and (number(record["tags"].get("building:levels")) or 0) <= (number(host["tags"].get("building:levels")) or 0)):
            continue  # a ground-level part inside a taller drawn outline only adds flicker
        tags = record["tags"]
        host = record.get("host") if record.get("host", {}).get("tags", {}).get("name") and not tags.get("name") else None
        info = host["tags"] if host else tags
        level_height = CAMPUS_LEVEL if record["campus"] else CITY_LEVEL
        levels = number(tags.get("building:levels"))
        name_en = (info.get("name:en") or "").strip()
        name_en = NAME_FIXES.get(name_en, name_en)
        ref = info.get("ref") or (name_en[5:] if name_en.startswith("Core ") else "")
        estimate = False
        height = number(tags.get("height"))
        if height is None and levels is not None:
            height = levels * level_height
        if height is None and record["campus"]:
            guess = (ESTIMATED_LEVELS.get(ref) or ESTIMATED_LEVELS.get(name_en) or 2) if not host else 2
            levels, height, estimate = guess, guess * level_height, True
        if height is None:
            kind = tags.get("building") or "yes"
            guess = CITY_DEFAULT_LEVELS.get(kind)
            if guess is None:  # untagged outlines: low and varied so the city never reads as a flat slab
                seed = int(abs(record["middle"][0] * 7.1 + record["middle"][1] * 3.7)) % 4
                guess = 2 + seed + (3 if area(record) > 900 else 0)
            height = guess * level_height
        base = number(tags.get("min_height"))
        if base is None:
            base = (number(tags.get("building:min_level")) or 0) * level_height
        if tags.get("building") == "roof":
            base = max(base, height - 1.2)
        shape = {"h": round(height, 1), "b": round(base, 1), "r": [flat(ring) for ring in record["rings"]]}
        if tags.get("roof:shape") == "skillion" and number(tags.get("roof:height")):
            shape["skillion"] = [round(number(tags.get("roof:direction")) or 0, 1), number(tags["roof:height"])]
        element = record["element"]
        hotel_part = HOTEL_ICON_PARTS.get(element["id"]) if element["type"] == "way" else None
        if hotel_part:
            if hotel_part == "tower":
                # Architectural height and storeys: skyscrapercenter.com/building/wd/13241
                shape.update(h=114.0, lv=28)
            campus_out.append({"id": "hotel-icon", "kind": "hotel", "part": hotel_part, **shape,
                               "en": "Hotel ICON · School of Hotel and Tourism Management",
                               "zh": "唯港荟 · 酒店及旅游业管理学院"})
            continue
        if not record["campus"]:
            city_out.append(shape)
            continue
        zh = "".join(SIMPLIFIED.get(char, char) for char in (info.get("name:zh") or "").strip())
        if name_en.startswith("Core "):
            zh = ref + " 栋"
        key = ("core-" + ref) if name_en.startswith("Core ") else (ref or re.sub(r"[^a-z0-9]+", "-", name_en.lower()).strip("-"))
        if not key:
            key = "campus-%d" % len(campus_out)
        elif not host:
            while key in used_ids:
                key += "+"
        used_ids.add(key)
        building = {"id": key, "kind": campus_kind(info, name_en), **shape}
        if name_en:
            building.update(en=name_en, zh=zh or name_en)
        if ref:
            building["ref"] = ref
        shown_levels = number(info.get("building:levels")) if host else (levels if not record["part"] or tags.get("name") else None)
        if shown_levels and not estimate:
            building["lv"] = int(shown_levels)
        if estimate:
            building["est"] = 1
        campus_out.append(building)

    areas = []
    for element in elements:
        tags = element.get("tags", {})
        if element["type"] != "way" or "building" in tags:
            continue
        kind = next((AREA_KIND[(key, tags[key])] for key in ("leisure", "landuse", "natural", "railway")
                     if (key, tags.get(key)) in AREA_KIND), None)
        if not kind or tags.get("layer", "0").startswith("-"):
            continue
        rings = polygon(element)
        if rings and math.dist(centroid(rings[0]), CENTER) <= RADIUS:
            area = {"t": kind, "r": [flat(ring) for ring in rings]}
            if kind == "pitch" and tags.get("sport"):
                area["sport"] = tags["sport"]
            if tags.get("alt_name:en") or tags.get("name:en"):  # University Square, the lawn by the library
                area["n"] = tags.get("alt_name:en") or tags["name:en"]
            areas.append(area)

    roads, rails, trees, tall, walks = [], [], [], [], []
    passages = {}  # footways through a building, by the nodes they start or end at
    for element in elements:
        tags = element.get("tags", {})
        if (element["type"] == "way" and tags.get("highway") == "footway" and element.get("nodes")
                and tags.get("tunnel") in ("yes", "building_passage")):
            route = [local(p) for p in element.get("geometry", []) if p]
            for node, path in ((element["nodes"][0], route), (element["nodes"][-1], route[::-1])):
                passages.setdefault(node, path)
    road_ways = [e for e in elements if e["type"] == "way" and e.get("tags", {}).get("highway") in ROAD_WIDTH
                 and e["tags"].get("tunnel") not in ("yes", "building_passage") and e["tags"].get("covered") != "yes"
                 and (number(e["tags"].get("layer")) or 0) >= 0]
    profiles = deck_profile(road_ways)
    for element in elements:
        tags = element.get("tags", {})
        if element["type"] == "node" and tags.get("natural") == "tree":
            point, height = local(element), number(tags.get("height"))
            if math.dist(point, CENTER) <= RADIUS:
                if height and height >= 8:  # surveyed specimen trees (University Square's two 15 m rain trees)
                    tall += [*point, round(height, 1)]
                else:
                    trees += point
            continue
        if (element["type"] == "way" and tags.get("highway") in ("footway", "pedestrian", "path")
                and tags.get("bridge") in ("yes", "viaduct") and (number(tags.get("layer")) or 0) >= 1):
            # Footbridges (天桥): the client draws the ones that actually cross a road.
            points = simplify([local(p) for p in element.get("geometry", []) if p], False, 0.5)
            for piece in clip_line(points, CENTER, RADIUS * 0.8):
                if sum(math.dist(a, b) for a, b in zip(piece, piece[1:])) >= 8:
                    walk = {"p": flat(piece), "layer": int(number(tags.get("layer")))}
                    if tags.get("covered") == "yes":
                        walk["covered"] = 1
                    if number(tags.get("level")) is not None:  # the floor it connects at (Block Z's bridge: level 2)
                        walk["level"] = number(tags.get("level"))
                    through = next((passages[n] for n in (element["nodes"][0], element["nodes"][-1]) if n in passages), None)
                    if through and len(through) > 1:  # where it carries on through a building (Block Z's gateway)
                        walk["through"] = flat(simplify(through, False, 0.5))
                    walks.append(walk)
            continue
        if element["type"] != "way" or tags.get("tunnel") in ("yes", "building_passage") or tags.get("covered") == "yes":
            continue
        layer = number(tags.get("layer")) or 0
        if layer < 0:
            continue
        points = simplify([local(p) for p in element.get("geometry", []) if p], False, 0.5)
        # Closed pedestrian areas (including the FJ/GH court) are plazas. A
        # raised strip of asphalt along the perimeter would block every doorway.
        if tags.get("highway") == "pedestrian" and tags.get("area") == "yes":
            continue
        if tags.get("highway") in ROAD_WIDTH:
            height, height_at = deck_height(tags), profiles.get(element["id"])
            for piece in clip_line(points, CENTER, RADIUS):
                if height and height_at:
                    piece = densify(piece, height_at)
                road = {"w": ROAD_WIDTH[tags["highway"]], "p": flat(piece)}
                if height:
                    road["y"] = round(height, 1)
                    if height_at:
                        heights = [round(height_at(point), 1) for point in piece]
                        if any(abs(value - height) > 0.05 for value in heights):
                            road["ys"] = heights  # a slip road or ramp: deck height at each point
                roads.append(road)
        elif tags.get("railway") == "rail":
            for piece in clip_line(points, CENTER, RADIUS):
                rails.append(flat(piece))
        elif tags.get("natural") == "tree_row":
            for piece in clip_line(points, CENTER, RADIUS):
                trees += flat(piece)

    campus_out.sort(key=lambda b: (b["id"], -b["h"]))
    return {
        "v": 1,
        "attribution": "© OpenStreetMap contributors",
        "license": "ODbL-1.0",
        "source": "https://www.openstreetmap.org/relation/1662329",
        "generated": osm.get("osm3s", {}).get("timestamp_osm_base", "")[:10] or date.today().isoformat(),
        "origin": [LAT0, LON0],
        "center": list(CENTER),
        "radius": RADIUS,
        "campus": [flat(ring) for ring in campus_rings],
        "buildings": campus_out,
        "city": city_out,
        "areas": areas,
        "roads": roads,
        "rails": rails,
        "trees": trees,
        "tall": tall,
        "walks": walks,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", nargs="?")
    parser.add_argument("target", nargs="?")
    parser.add_argument("--print-query", action="store_true")
    args = parser.parse_args()
    if args.print_query:
        sys.stdout.write(QUERY)
        return
    if not args.source or not args.target:
        parser.error("source and target are required unless --print-query is given")
    with open(args.source, encoding="utf-8") as handle:
        model = build(json.load(handle))
    text = json.dumps(model, ensure_ascii=False, separators=(",", ":"))
    with open(args.target, "w", encoding="utf-8") as handle:
        handle.write(text + "\n")
    print(f"{args.target}: {len(model['buildings'])} campus volumes, {len(model['city'])} city volumes, "
          f"{len(model['areas'])} areas, {len(model['roads'])} roads, {len(text) // 1024} KB")


if __name__ == "__main__":
    main()
