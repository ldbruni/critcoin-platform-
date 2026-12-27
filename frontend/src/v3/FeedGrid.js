// The Feed's posts, and one post opened up.
//
// Posts arrive without any author field - the API never sends one. The only
// ownership signal is `mineIds`, the ids from the viewer's own signed request.
import React, { useEffect, useRef } from "react";
import { cloudinaryVariant, THUMB, THUMB_2X, FULL } from "../utils/cloudinary";

function timeAgo(date) {
  const seconds = Math.max(0, (Date.now() - new Date(date).getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(date).toLocaleDateString();
}

export default function FeedGrid({ posts, mineIds, onOpen }) {
  return (
    <div className="feed">
      {posts.map((post) => {
        const cover = post.images?.[0];
        return (
          <button
            key={post._id} type="button" className={post.hidden ? "hidden-post" : undefined} onClick={() => onOpen(post)}
            aria-label={post.text ? `Open post: ${post.text.slice(0, 60)}` : "Open post"}
          >
            {cover && (
              <img
                src={cloudinaryVariant(cover.url, THUMB)}
                srcSet={`${cloudinaryVariant(cover.url, THUMB)} 400w, ${cloudinaryVariant(cover.url, THUMB_2X)} 800w`}
                sizes="(max-width: 719px) 46vw, 270px" width={cover.width || undefined} height={cover.height || undefined}
                loading="lazy" decoding="async" alt=""
              />
            )}
            {post.text && <span className={cover ? "caption" : "caption words"}>{post.text}</span>}
            <span className="small soft">
              {timeAgo(post.createdAt)}
              {post.images?.length > 1 && `, ${post.images.length} images`}
              {mineIds?.has(post._id) && <strong>, yours</strong>}
              {post.hidden && <strong>, hidden</strong>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// One post. Originals load only here, and still through a size-limited,
// metadata-stripped Cloudinary variant.
export function FeedPostViewer({ post, mine, onClose }) {
  const closeRef = useRef(null);

  useEffect(() => {
    if (!post) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [post, onClose]);

  if (!post) return null;
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Post" onClick={onClose}>
      <button ref={closeRef} type="button" className="btn" onClick={onClose}>Close</button>
      <div onClick={(e) => e.stopPropagation()}>
        {post.images.map((img, i) => (
          <img
            key={img.url} src={cloudinaryVariant(img.url, FULL)} width={img.width || undefined} height={img.height || undefined}
            loading={i === 0 ? "eager" : "lazy"} alt=""
          />
        ))}
        {post.text && <p className="viewer-text">{post.text}</p>}
        <p className="small">
          {new Date(post.createdAt).toLocaleString()}
          {mine && <strong>, yours</strong>}
          {post.hidden && <strong>, hidden by your instructor</strong>}
        </p>
      </div>
    </div>
  );
}
