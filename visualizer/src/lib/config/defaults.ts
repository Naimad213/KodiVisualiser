// Adapted from the Pedro Pathing Visualizer, Apache License 2.0. See NOTICE.
/**
 * The floor inside the perimeter walls, in millimeters; coordinates run from 0
 * to this. Six 609.6 mm tiles make 3657.6 mm, and the walls cover the outer
 * 31.75 mm of the edge tiles.
 */
export const FIELD_SIZE = 3594.1;
export const TILE_SIZE = 609.6;
/**
 * The field image shows all six tiles at full size, so it extends this far past
 * the floor on every side and is cropped to it.
 */
export const FIELD_IMAGE_OVERHANG = (6 * TILE_SIZE - FIELD_SIZE) / 2;
/** The BIOBUZZ field, relative so that it loads under /kodi/ too. */
export const FIELD_IMAGE = "fields/biobuzz-light.webp";
