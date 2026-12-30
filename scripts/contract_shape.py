"""Compares a real API answer with the fake one used in UI tests: fields, types and status words.
Usage: python scripts/contract_shape.py real.json mock.json"""
import json, sys

CODES = ("status", "type", "kind", "state", "source")

def kind(v):
    return {bool: "true/false", int: "number", float: "number", str: "text",
            list: "list", dict: "object", type(None): "empty"}[type(v)]

def compare(real, mock, path="answer"):
    if real is None or mock is None: return []
    if kind(real) != kind(mock): return [f"{path}: real is {kind(real)}, fake is {kind(mock)}"]
    if isinstance(real, dict):
        out = [f"{path}.{k}: the real API does not send this" for k in mock.keys() - real.keys()]
        out += [f"{path}.{k}: missing from the fake" for k in real.keys() - mock.keys()]
        for k in real.keys() & mock.keys(): out += compare(real[k], mock[k], f"{path}.{k}")
        return out
    if isinstance(real, list) and real and mock:
        return sorted({p for item in mock for p in compare(real[0], item, path + "[]")})
    return []

def words(value, found):
    """Collects every value of fields such as workStatus or type."""
    if isinstance(value, list):
        for item in value: words(item, found)
    elif isinstance(value, dict):
        for k, v in value.items():
            if isinstance(v, str) and k.lower().endswith(CODES): found.setdefault(k, set()).add(v)
            words(v, found)
    return found

real, mock = (json.load(open(p, encoding="utf-8")) for p in sys.argv[1:3])
problems = compare(real, mock)
known = words(real, {})
for field, values in words(mock, {}).items():
    for value in values - known.get(field, set()):
        problems.append(f"{field}: the fake uses '{value}', which the real answer never contained")
print("\n".join(sorted(problems)) or "Same shape and words.")
sys.exit(1 if problems else 0)
