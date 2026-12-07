"""The target silhouette, shared by sculpt.py and check_shape.py.

The mask is a text file the same size as the tree. Each cell says what the
tree should have there:

    (   the moon: the bracket that opens the program, top left
    *   the star
    #   the body: code, no comments
    |   the trunk

    python3 tools/shape.py 40 > tools/tree.mask    # a cone with 40 body rows
"""
import sys
from pathlib import Path

MASK = Path(__file__).with_name("tree.mask")


def cone(body_rows, trunk_width=7, trunk_rows=3):
    """A star on row 0, a body widening by 2 a row from 3, and a trunk."""
    axis = body_rows
    rows = ["(" + " " * (axis - 1) + "*"]
    rows += [" " * (axis - r) + "#" * (2 * r + 1) for r in range(1, body_rows + 1)]
    rows += [" " * (axis - trunk_width // 2) + "|" * trunk_width] * trunk_rows
    return rows


def read(path=MASK):
    """Rows of the mask, plus the role of each row and its target span."""
    rows = Path(path).read_text().rstrip("\n").split("\n")
    spec = []
    for r, line in enumerate(rows):
        cells = [(c, ch) for c, ch in enumerate(line) if ch not in " ("]
        roles = {ch for _, ch in cells}
        assert len(roles) == 1, f"mask row {r} mixes roles {roles}"
        role = {"*": "star", "#": "body", "|": "trunk"}[roles.pop()]
        spec.append((role, cells[0][0], cells[-1][0] + 1))
    moon = rows[0].startswith("(")
    return rows, spec, moon


if __name__ == "__main__":
    print("\n".join(cone(int(sys.argv[1]))))
