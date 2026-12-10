/**
 * The floor inside the perimeter walls, in inches; coordinates run from 0 to
 * this. Six 24" tiles make 144", and the walls cover the outer 1.25" of the
 * edge tiles.
 */
export const FIELD_SIZE = 141.5;
export const TILE_SIZE = 24;
/**
 * The field image shows all six tiles at full size, so it extends this far past
 * the floor on every side and is cropped to it.
 */
export const FIELD_IMAGE_OVERHANG = (6 * TILE_SIZE - FIELD_SIZE) / 2;
/** The BIOBUZZ field, relative so that it loads under /kodi/ too. */
export const FIELD_IMAGE = "fields/biobuzz-light.webp";
