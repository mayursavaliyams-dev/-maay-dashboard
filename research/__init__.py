"""ANTIGRAVITY research — Python analysis over the same data the Node bot uses.

The trading bot stays in Node. This package only READS `bt-data/` and `data/`;
it never writes to them, never talks to a broker, and never imports anything
from the bot's runtime.

The rule for every port of an existing Node script: it is not trusted until a
test proves it reproduces the Node numbers exactly. See research/README.md.
"""
