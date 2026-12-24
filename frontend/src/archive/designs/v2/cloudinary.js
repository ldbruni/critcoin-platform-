// Derived delivery sizes for a stored Cloudinary URL.
//
// The database holds one URL per image. Cloudinary renders any size from it on
// request, so a feed thumbnail is the same asset with a transformation spliced
// into the path - no extra storage. f_auto serves WebP/AVIF where supported,
// q_auto picks the quality, and any transformed delivery strips the photo's
// metadata (EXIF, GPS) from what the browser receives.

export const THUMB = "c_limit,w_400,f_auto,q_auto";
export const THUMB_2X = "c_limit,w_800,f_auto,q_auto";
export const FULL = "c_limit,w_1600,f_auto,q_auto";

const CLOUDINARY_UPLOAD = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//;

export function isCloudinaryUrl(url) {
  return Boolean(url) && CLOUDINARY_UPLOAD.test(url);
}

export function cloudinaryVariant(url, transformation) {
  if (!isCloudinaryUrl(url)) return url;
  return url.replace("/image/upload/", `/image/upload/${transformation}/`);
}

// Every project image display builds its URL here, so a rotation shows the
// same everywhere. `project` is anything with `image` and `rotation` (live or
// archived). The rotation is a delivery transformation (a_90 = 90° clockwise)
// chained before f_auto,q_auto; Cloudinary's default EXIF auto-orientation runs
// first, so the manual turn is applied on top of it. The stored file is never
// touched. An unrotated image keeps its original URL, exactly as before.
export const ROTATIONS = [0, 90, 180, 270];

export function projectImageUrl(project) {
  const url = project?.image;
  const rotation = Number(project?.rotation) || 0;
  if (!ROTATIONS.includes(rotation) || rotation === 0) return url;
  return cloudinaryVariant(url, `a_${rotation}/f_auto,q_auto`);
}
