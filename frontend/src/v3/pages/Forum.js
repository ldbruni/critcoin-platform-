// Forum: messages to the class, with votes and comments.
import React, { useEffect, useState } from "react";
import { fetchBalance } from "../../utils/balance";
import { decodeText } from "../../utils/decodeText";
import { authorizedFetch, connectAccount, sessionHeaders, SignInStopped, useSession } from "../../utils/session";
import { BASE, Connect, Face, LoadFailed, Page, Who } from "../common";

const API = { posts: `${BASE}/posts`, profiles: `${BASE}/profiles`, comments: `${BASE}/comments` };

const Author = ({ name, photo, date, size }) => (
  <div className="author">
    <Face src={photo} name={name} size={size} />
    <p><strong>{name}</strong><br /><span className="small soft">{new Date(date).toLocaleString()}</span></p>
  </div>
);

// Press a vote again to take it back.
function CommentVotes({ comment, disabled, onVote, onUnvote, children }) {
  const button = (way, arrow, count) => (
    <button
      type="button" className="vote" aria-pressed={comment.myVote === way} disabled={disabled}
      aria-label={`${way === "up" ? "Upvote" : "Downvote"}, ${count || 0} so far`}
      onClick={() => (comment.myVote === way ? onUnvote() : onVote(`${way}vote`))}
    >{arrow} {count || 0}</button>
  );
  return (
    <div className="row">
      {button("up", "↑", comment.upvotes)}
      {button("down", "↓", comment.downvotes)}
      <strong title="Votes up minus votes down">{comment.netVotes > 0 ? "+" : ""}{comment.netVotes}</strong>
      {children}
    </div>
  );
}

export default function Forum() {
  const [wallet, setWallet] = useState(null);
  const [profile, setProfile] = useState(null);
  const [balance, setBalance] = useState(0);
  const [posts, setPosts] = useState(null); // null until loaded
  const [failed, setFailed] = useState(false);
  const [newPost, setNewPost] = useState("");
  const [comments, setComments] = useState({}); // { postId: [comments] }
  const [newComment, setNewComment] = useState({}); // { postId: "text" }
  const [replyingTo, setReplyingTo] = useState({}); // { commentId: "text" }
  const [showComments, setShowComments] = useState({}); // { postId: boolean }

  // Again after signing in, for your own votes.
  const token = useSession().session?.token;
  useEffect(() => {
    fetchPosts();
    Object.keys(comments).forEach(fetchComments);
  }, [token]);

  const fetchPosts = async () => {
    try {
      // 1) Load posts
      const res = await fetch(API.posts, { headers: sessionHeaders() });
      if (!res.ok) {
        const t = await res.text();
        console.error("Fetch posts failed:", t);
        setFailed(true);
        return;
      }
      const data = await res.json(); // array of { _id, authorWallet, content, createdAt, upvotes, downvotes }

      // 2) Load all profiles (non-archived) — backend route: GET /api/profiles
      let profileMap = {};
      let profiles = [];
      try {
        const profRes = await fetch(API.profiles);
        if (profRes.ok) {
          profiles = await profRes.json(); // [{ wallet, name, photo, ... }]
          profileMap = Object.fromEntries(
            profiles.map(p => [p.wallet.toLowerCase(), p.name])
          );
        } else {
          const t = await profRes.text();
          console.warn("Profile list fetch not OK:", t);
        }
      } catch (err) {
        console.warn("Profile list fetch error (will fallback to wallet):", err);
      }

      // 3) Enrich posts with profile info including photos
      const enriched = data.map(post => {
        const w = post.authorWallet?.toLowerCase();
        const profileData = w && profiles.find(p => p.wallet.toLowerCase() === w);

        return {
          ...post,
          authorName: (w && profileMap[w]) || post.authorWallet || "Unknown",
          authorPhoto: profileData?.photo
        };
      });

      setPosts(enriched);
      setFailed(false);
    } catch (err) {
      console.error("Network error in fetchPosts:", err);
      setFailed(true);
    }
  };

  const connectWallet = async (event) => {
    try {
      const addr = await connectAccount(event);
      setWallet(addr);

      // Balance comes from the database ledger, not the chain.
      setBalance(await fetchBalance(addr));

      // Load user's profile by wallet (OK if 404)
      try {
        const res = await fetch(`${API.profiles}/${addr}`);
        if (res.ok) {
          const prof = await res.json();
          setProfile(prof);
        } else if (res.status === 404) {
          console.info("No profile found for this wallet yet.");
          setProfile(null);
        } else {
          const t = await res.text();
          console.error("Profile fetch failed:", t);
          setProfile(null);
        }
      } catch (err) {
        console.error("Profile fetch network error:", err);
        setProfile(null);
      }
    } catch (err) {
      console.error("Wallet connect error:", err);
    }
  };

  const submitPost = async (e) => {
    e.preventDefault();
    // Require wallet and profile. Roster membership is the real gate and is
    // enforced server-side; there is no CritCoin balance requirement.
    if (!wallet) { alert("Connect wallet first"); return; }
    if (!profile) { alert("Create a profile before posting"); return; }
    if (!newPost.trim()) { alert("Post cannot be empty"); return; }
    
    // Validate post length (match backend 2000 char limit)
    if (newPost.trim().length > 2000) {
      alert("Post is too long. Maximum 2000 characters allowed.");
      return;
    }

    try {
      const res = await authorizedFetch(API.posts, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authorWallet: wallet, content: newPost })
      });

      if (!res.ok) {
        const error = await res.json().catch(async () => ({ error: await res.text() }));
        console.error("Post failed:", error);
        
        if (error.errors && Array.isArray(error.errors)) {
          // Handle validation errors
          const errorMessages = error.errors.map(err => err.msg).join(", ");
          alert("Post validation failed: " + errorMessages);
        } else {
          alert("Post failed: " + (error.error || error));
        }
        return;
      }

      setNewPost("");
      fetchPosts();
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Network error submitting post:", err);
      if (err.name === 'NetworkError' || err.message.includes('fetch')) {
        alert("Network error. Please check your internet connection and try again.");
      } else {
        alert("Error submitting post. Please try again.");
      }
    }
  };

  const vote = async (id, type) => {
    if (!wallet) {
      alert("Connect wallet to vote");
      return;
    }

    try {
      const res = await authorizedFetch(`${API.posts}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId: id, type, voterWallet: wallet })
      });

      if (!res.ok) {
        const error = await res.json().catch(async () => ({ error: await res.text() }));
        console.error("Vote failed:", error);

        if (error.errors && Array.isArray(error.errors)) {
          // Handle validation errors
          const errorMessages = error.errors.map(err => err.msg).join(", ");
          alert("Vote validation failed: " + errorMessages);
        } else {
          alert("Vote failed: " + (error.error || error));
        }
        return;
      }

      fetchPosts();
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Vote error:", err);
      if (err.name === 'NetworkError' || err.message.includes('fetch')) {
        alert("Network error. Please check your internet connection and try again.");
      } else {
        alert("Voting failed. Please try again.");
      }
    }
  };

  const fetchComments = async (postId) => {
    try {
      const res = await fetch(`${API.comments}/post/${postId}`, { headers: sessionHeaders() });
      if (res.ok) {
        const data = await res.json();
        setComments(prev => ({ ...prev, [postId]: data }));
      }
    } catch (err) {
      console.error("Failed to fetch comments:", err);
    }
  };

  const toggleComments = (postId) => {
    const isShowing = showComments[postId];
    setShowComments(prev => ({ ...prev, [postId]: !isShowing }));

    // Fetch comments if showing for first time
    if (!isShowing && !comments[postId]) {
      fetchComments(postId);
    }
  };

  const submitComment = async (postId, parentCommentId = null) => {
    if (!wallet || !profile) {
      alert("Connect wallet and create profile to comment");
      return;
    }

    const text = parentCommentId ? replyingTo[parentCommentId] : newComment[postId];
    if (!text || !text.trim()) {
      alert("Comment cannot be empty");
      return;
    }

    if (text.length > 1000) {
      alert("Comment too long (max 1000 characters)");
      return;
    }

    try {
      const res = await authorizedFetch(API.comments, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postId,
          authorWallet: wallet,
          text: text.trim(),
          parentCommentId
        })
      });

      if (res.ok) {
        // Clear input
        if (parentCommentId) {
          setReplyingTo(prev => ({ ...prev, [parentCommentId]: "" }));
        } else {
          setNewComment(prev => ({ ...prev, [postId]: "" }));
        }
        // Refresh comments
        fetchComments(postId);
      } else {
        const error = await res.text();
        alert("Failed to post comment: " + error);
      }
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Comment submission error:", err);
      alert("Error posting comment");
    }
  };

  const voteComment = async (commentId, voteType, postId) => {
    if (!wallet) {
      alert("Connect wallet to vote");
      return;
    }

    try {
      const res = await authorizedFetch(`${API.comments}/${commentId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet, voteType })
      });

      if (res.ok) {
        fetchComments(postId);
      } else {
        const error = await res.text();
        alert("Vote failed: " + error);
      }
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Comment vote error:", err);
      alert("Error voting on comment");
    }
  };

  const unvoteComment = async (commentId, postId) => {
    if (!wallet) return;

    try {
      const res = await authorizedFetch(`${API.comments}/${commentId}/unvote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet })
      });

      if (res.ok) {
        fetchComments(postId);
      }
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Unvote error:", err);
    }
  };

  // Open or close the reply box under a comment.
  const toggleReply = (id) => setReplyingTo((prev) => {
    if (prev[id] === undefined) return { ...prev, [id]: "" };
    const next = { ...prev };
    delete next[id];
    return next;
  });
  const votesOn = (comment, postId, children) => (
    <CommentVotes
      comment={comment} disabled={!wallet}
      onVote={(type) => voteComment(comment._id, type, postId)} onUnvote={() => unvoteComment(comment._id, postId)}
    >{children}</CommentVotes>
  );

  return (
    <Page title="Forum" aside={wallet && <Who wallet={wallet} name={profile?.name} balance={balance} />}>
      {!wallet ? <Connect onConnect={connectWallet}>Connect your wallet to post, comment and vote.</Connect>
        : profile ? (
          <form className="own-form compose" onSubmit={submitPost}>
            <label>
              <span>New message</span>
              <textarea className="field" value={newPost} onChange={(e) => setNewPost(e.target.value)} rows={4} placeholder="Write your message" maxLength="2000" required />
            </label>
            <div className="row">
              <button type="submit" className="btn">Post Message</button>
              <p className={newPost.length > 1800 ? "small" : "small soft"}>{newPost.length.toLocaleString()} of 2,000 characters</p>
            </div>
          </form>
        ) : <p className="blank"><span><a href="/profiles">Create a profile</a> to post.</span></p>}

      <section className="round">
        <h2 className="section">Messages</h2>
        {failed && <LoadFailed what="the forum" onRetry={fetchPosts} />}
        {!posts ? !failed && <p className="blank soft" role="status">Loading messages…</p>
          : !posts.length ? <p className="blank">No messages yet. Write the first one.</p>
          : (
            <ul className="lines">
              {posts.map((p) => {
                const open = Boolean(showComments[p._id]);
                const all = comments[p._id];
                return (
                  <li key={p._id} className="post">
                    <Author name={p.authorName} photo={p.authorPhoto} date={p.createdAt} size={48} />
                    <div className="post-body">
                      <p className="prose said">{decodeText(p.content)}</p>
                      <div className="row">
                        {wallet ? ["up", "down"].map((way) => (
                          <button
                            key={way} type="button" className="vote" aria-pressed={p.myVote === way} disabled={p.myVote === way}
                            title={p.myVote === way ? `You ${way}voted this` : way === "up" ? "Upvote" : "Downvote"} onClick={() => vote(p._id, way)}
                          >{way === "up" ? "↑ Upvote" : "↓ Downvote"} <strong>{p[`${way}votes`] || 0}</strong></button>
                        )) : <p className="soft">↑ {p.upvotes || 0} up, ↓ {p.downvotes || 0} down. Connect to vote.</p>}
                        <button type="button" className="btn-plain" aria-expanded={open} onClick={() => toggleComments(p._id)}>
                          {open ? "Hide comments" : "Comments"}{all ? ` (${all.length})` : ""}
                        </button>
                      </div>

                      {open && (
                        <div className="comments">
                          {wallet && profile && (
                            <div className="own-form">
                              <textarea
                                className="field" rows={2} maxLength="1000" placeholder="Write a comment" aria-label="Your comment"
                                value={newComment[p._id] || ""} onChange={(e) => setNewComment((prev) => ({ ...prev, [p._id]: e.target.value }))}
                              />
                              <div><button type="button" className="btn" onClick={() => submitComment(p._id)}>Post Comment</button></div>
                            </div>
                          )}
                          {all && !all.length && <p className="soft">No comments yet.</p>}
                          {all && all.filter((c) => !c.parentCommentId).map((comment) => (
                            <div key={comment._id} className="comment">
                              <Author name={comment.authorName} photo={comment.authorPhoto} date={comment.createdAt} size={36} />
                              <p className="prose">{comment.text}</p>
                              {votesOn(comment, p._id, wallet && profile && (
                                <button type="button" className="btn-plain" onClick={() => toggleReply(comment._id)}>
                                  {replyingTo[comment._id] === undefined ? "Reply" : "Cancel reply"}
                                </button>
                              ))}
                              {replyingTo[comment._id] !== undefined && (
                                <div className="own-form">
                                  <textarea
                                    className="field" rows={2} maxLength="1000" placeholder="Write a reply" aria-label={`Your reply to ${comment.authorName}`}
                                    value={replyingTo[comment._id]} onChange={(e) => setReplyingTo((prev) => ({ ...prev, [comment._id]: e.target.value }))}
                                  />
                                  <div><button type="button" className="btn" onClick={() => submitComment(p._id, comment._id)}>Post Reply</button></div>
                                </div>
                              )}
                              {all.filter((r) => r.parentCommentId === comment._id).map((reply) => (
                                <div key={reply._id} className="comment reply">
                                  <Author name={reply.authorName} photo={reply.authorPhoto} date={reply.createdAt} size={28} />
                                  <p className="prose">{reply.text}</p>
                                  {votesOn(reply, p._id)}
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
      </section>
    </Page>
  );
}
