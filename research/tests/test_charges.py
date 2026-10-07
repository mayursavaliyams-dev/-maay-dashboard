"""charges.py must give exactly what charges.js gives, rounding included."""
import json

from research.charges import round_trip_charges
from research.jsnum import js_round, js_to_fixed

from .conftest import needs_node, run_node

CASES = [
    (100, 120, 75),
    (100, None, 75),
    (1.4, 1.35, 3445),
    (0.05, 0.05, 50),
    (250.25, 0, 15),
    (0, 0, 75),
    (-5, 10, 75),          # Math.max(0, …) clamps a negative premium
    (33.333, 44.4449, 1800),
    (1234.5, 987.65, 450),
]


@needs_node
def test_matches_node_exactly():
    code = ("const {roundTripCharges:r}=require('./charges');"
            f"const cases={json.dumps([[a, b, q] for a, b, q in CASES])};"
            "console.log(JSON.stringify(cases.map(([a,b,q])=>r(a,b===null?undefined:b,q))));")
    node = json.loads(run_node(code))
    for (a, b, q), expected in zip(CASES, node):
        got = round_trip_charges(a, b, q)
        assert got == expected, f'{(a, b, q)}: python {got} != node {expected}'


def test_exit_defaults_to_entry():
    assert round_trip_charges(100, None, 75) == round_trip_charges(100, 100, 75)


def test_flat_brokerage_on_both_legs():
    assert round_trip_charges(0, 0, 75)['breakdown']['brokerage'] == 40


def test_js_rounding_is_not_bankers():
    assert js_round(2.5) == 3 and round(2.5) == 2
    assert js_round(-2.5) == -2
    assert js_to_fixed(1.005, 2) == 1.0   # the binary value of 1.005 is just below 1.005
    assert js_to_fixed(0.125, 2) == 0.13  # 0.125 is exact in binary; JS rounds the tie up
