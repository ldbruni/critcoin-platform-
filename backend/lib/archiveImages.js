// Server-side copy of frontend/src/utils/cloudinary.js projectImageUrl, so
// verify-archive requests exactly the URL a page displays for a rotated image.
const CLOUDINARY_UPLOAD = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//;
const ROTATIONS = [0, 90, 180, 270];

function projectImageUrl(project) {
  const url = project?.image;
  const rotation = Number(project?.rotation) || 0;
  if (!ROTATIONS.includes(rotation) || rotation === 0 || !CLOUDINARY_UPLOAD.test(url || "")) return url;
  return url.replace("/image/upload/", `/image/upload/a_${rotation}/f_auto,q_auto/`);
}

module.exports = { projectImageUrl };
