/** The image grid: the hidden picture is sampled to this many cells, in a 9:16 frame. */
export const COLS = 160;
export const ROWS = 220;
export const KEY_ASPECT = 9 / 16;

/** The key camera: the one place every glyph lines up from. It sits at (0, 0, KEY_DIST) and looks at the origin. */
export const KEY_FOV_Y = 36;
export const KEY_DIST = 10;
export const TAN_Y = Math.tan((KEY_FOV_Y * Math.PI) / 360);
export const TAN_X = TAN_Y * KEY_ASPECT;

/**
 * Glyphs sit between NEAR and FAR along their rays (distance in front of the key camera).
 * The depth range is chosen against the 15° test, not by eye: orbiting the origin by θ
 * moves a glyph at depth z sideways on screen by about θ·KEY_DIST·(1/z − 1/z′) relative to
 * one at z′, so a cell's glyphs spread over θ·KEY_DIST·(1/NEAR − 1/FAR) / (cell angle).
 * At 15° that is about 190 cells, wider than the picture, so nothing of it survives. At
 * 1° it is 13 cells (soft), at 0.1° just over one cell (sharp): the lock-in is a snap.
 */
export const NEAR = 5;
export const FAR = 30;

/** Glyph budget for a picture: the target, and the range any picture must land in. */
export const BUDGET = 50_000;
export const BUDGET_MIN = 30_000;
export const BUDGET_MAX = 80_000;
/** Cells darker than this (perceptual lightness after levelling) are skipped, so the void stays empty. */
export const BLACK_CUT = 0.08;
export const MAX_COPIES = 48;

export const STRAYS = 360;

/** The record take, in seconds; everything that moves repeats with this period, so it loops. */
export const TAKE = 20;

export const REEL_W = 1080;
export const REEL_H = 1920;
