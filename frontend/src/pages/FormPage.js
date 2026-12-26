// src/pages/ForumPage.js
// Build: 2025-10-27-05:00 - Added comments with replies and voting
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchBalance } from "../utils/balance";
import { authorizedFetch, connectAccount, sessionHeaders, SignInStopped, useSession } from "../utils/session";
import { decodeText } from "../utils/decodeText";
// import { UpvoteEmoji, DownvoteEmoji } from "../components/Emoji";

export default function ForumPage() {
  const [wallet, setWallet] = useState(null);
  const [profile, setProfile] = useState(null);
  const [balance, setBalance] = useState(0);
  const [posts, setPosts] = useState([]);
  const [newPost, setNewPost] = useState("");
  const [comments, setComments] = useState({}); // { postId: [comments] }
  const [newComment, setNewComment] = useState({}); // { postId: "text" }
  const [replyingTo, setReplyingTo] = useState({}); // { commentId: "text" }
  const [showComments, setShowComments] = useState({}); // { postId: boolean }

  const API = {
    profiles: process.env.REACT_APP_API_URL ? `${process.env.REACT_APP_API_URL}/api/profiles` : "http://localhost:3001/api/profiles",
    posts: process.env.REACT_APP_API_URL ? `${process.env.REACT_APP_API_URL}/api/posts` : "http://localhost:3001/api/posts",
    comments: process.env.REACT_APP_API_URL ? `${process.env.REACT_APP_API_URL}/api/comments` : "http://localhost:3001/api/comments"
  };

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

        // Debug logging
        if (w && profileData) {
          console.log("📸 Found profile for", w, "- photo:", profileData.photo);
        } else if (w) {
          console.warn("⚠️ No profile found for wallet:", w);
        }

        return {
          ...post,
          authorName: (w && profileMap[w]) || post.authorWallet || "Unknown",
          authorPhoto: profileData?.photo
        };
      });

      console.log("📝 Enriched posts with photos:", enriched.map(p => ({ author: p.authorName, photo: p.authorPhoto })));
      setPosts(enriched);
    } catch (err) {
      console.error("Network error in fetchPosts:", err);
    }
  };

  const connectWallet = async (event) => {
    try {
      const addr = await connectAccount(event);
      setWallet(addr);

      // Balance comes from the database ledger, not the chain.
      setBalance(await fetchBalance(addr));

      // Load user’s profile by wallet (OK if 404)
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
        alert("❌ Network error. Please check your internet connection and try again.");
      } else {
        alert("❌ Error submitting post. Please try again.");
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
        alert("❌ Network error. Please check your internet connection and try again.");
      } else {
        alert("❌ Voting failed. Please try again.");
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

  return (
    <div className="artistic-container" style={{ padding: "2rem", maxWidth: "800px", margin: "0 auto" }}>
      <div className="v2-masthead">
        <div className="v2-kicker">CritCoin · Forum</div>
        <h1 className="gothic-title gothic-text">CritCoin Forum</h1>
      </div>

      {!wallet ? (
        <div className="artistic-card" style={{ textAlign: "center", padding: "2rem" }}>
          <h3 className="royal-text">Wallet Connection Required</h3>
          <p style={{ marginBottom: "1.5rem", fontFamily: 'var(--font-body)', fontStyle: 'italic' }}>Connect your wallet to access the forum</p>
          <button onClick={connectWallet} className="artistic-btn">Connect Wallet</button>
        </div>
      ) : (
        <>
          <div className="artistic-card" style={{ marginBottom: "1.5rem", background: 'linear-gradient(135deg, rgba(22, 163, 74, 0.05), rgba(37, 99, 235, 0.03))', border: '2px solid var(--status-positive)' }}>
            <p style={{ fontFamily: 'var(--font-body)', fontSize: '1.1rem' }}>
              <span className="sage-text" style={{ fontWeight: '600' }}>User:</span> <code style={{ color: 'var(--accent-orange)', background: 'rgba(0,0,0,0.3)', padding: '0.2rem 0.5rem', borderRadius: '3px' }}>{profile?.name || wallet}</code> 
              <span style={{ margin: '0 1rem', color: 'rgba(255,255,255,0.5)' }}>•</span>
              <span className="royal-text" style={{ fontWeight: '600' }}>Balance:</span> <span style={{ color: 'var(--accent-orange)', fontWeight: 'bold' }}>{balance}</span> <span className="silver-text">CritCoin</span>
            </p>
          </div>

          {profile ? (
            <div className="artistic-form">
              <h3 className="copper-text" style={{ marginBottom: '1rem', fontFamily: 'var(--font-heading)' }}>Share Your Thoughts</h3>
              <textarea
                value={newPost}
                onChange={(e) => setNewPost(e.target.value)}
                rows={4}
                placeholder="Write your message... (max 2000 characters)"
                maxLength="2000"
                required
                className="artistic-input"
                style={{ fontFamily: 'var(--font-body)', minHeight: '120px', resize: 'vertical' }}
              />
              <div style={{ 
                fontSize: "0.8em", 
                color: newPost.length > 1800 ? "var(--accent-orange)" : "rgba(255,255,255,0.6)", 
                textAlign: "right",
                fontFamily: 'var(--font-body)',
                marginTop: '0.5rem'
              }}>
                {newPost.length}/2000 characters
              </div>
              <div style={{ marginTop: '1rem', textAlign: 'center' }}>
                <button type="submit" onClick={submitPost} className="artistic-btn">Post Message</button>
              </div>
            </div>
          ) : (
            <div className="artistic-card" style={{ 
              border: '2px solid var(--accent-orange)', 
              background: 'rgba(255, 102, 0, 0.1)',
              textAlign: 'center'
            }}>
              <p style={{ color: "var(--accent-orange)", fontFamily: 'var(--font-mono)', fontWeight: 'bold' }}>
                ⚠️ PROFILE REQUIRED — <Link to="/profiles" style={{ color: 'var(--accent-orange)' }}>Initialize Identity Matrix</Link> to broadcast
              </p>
            </div>
          )}
        </>
      )}

      <div style={{ height: '2px', background: 'var(--gradient-primary)', margin: '2rem 0', borderRadius: '1px' }}></div>
      <div className="artistic-card" style={{ background: 'rgba(26, 26, 26, 0.6)', padding: '1rem' }}>
        <h2 className="sage-text" style={{ marginBottom: '1.5rem', textAlign: 'center', fontFamily: 'var(--font-heading)' }}>Forum Posts</h2>
      </div>
      
      {posts.map((p) => (
        <div key={p._id} className="artistic-card" style={{ 
          marginBottom: "1.5rem", 
          background: 'rgba(42, 42, 42, 0.8)',
          border: '1px solid var(--dark-border)',
          position: 'relative',
          overflow: 'hidden'
        }}>
          {/* Glowing border animation */}
          <div style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: '2px',
            background: 'var(--gradient-accent)',
            animation: 'pulse 3s ease-in-out infinite'
          }}></div>
          
          <div style={{ display: "flex", alignItems: "center", marginBottom: "1rem" }}>
            {p.authorPhoto ? (
              <img
                src={p.authorPhoto}
                alt="Profile"
                className="artistic-profile-img"
                style={{
                  width: "50px",
                  height: "50px",
                  marginRight: "1rem"
                }}
                onError={(e) => {
                  console.error("❌ Failed to load photo for author:", p.authorName);
                  console.error("❌ Photo URL:", e.target.src);
                  e.target.style.display = 'none';
                  e.target.nextSibling.style.display = 'flex';
                }}
                onLoad={() => console.log("✅ Photo loaded successfully for:", p.authorName)}
              />
            ) : null}
            <div style={{
              width: "50px",
              height: "50px",
              borderRadius: "50%",
              background: 'var(--gradient-secondary)',
              display: p.authorPhoto ? 'none' : 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginRight: "1rem",
              fontSize: '1.5rem'
            }}>P</div>
            <div style={{ flex: 1 }}>
              <div style={{ 
                fontFamily: 'var(--font-heading)', 
                color: 'var(--accent-orange)',
                fontWeight: '600',
                marginBottom: '0.25rem'
              }}>
                {p.authorName}
              </div>
              <div style={{ 
                fontSize: "0.8rem",
                color: "rgba(255,255,255,0.5)",
                fontFamily: 'var(--font-body)',
                fontStyle: 'italic'
              }}>
                {new Date(p.createdAt).toLocaleString()}
              </div>
            </div>
          </div>
          <div style={{
            background: 'rgba(0, 0, 0, 0.3)',
            border: '1px solid var(--dark-elevated)',
            borderRadius: '8px',
            padding: '1rem',
            marginBottom: '1rem',
            fontFamily: 'var(--font-mono)',
            lineHeight: '1.6'
          }}>
            {decodeText(p.content)}
          </div>
          <div style={{ 
            display: "flex", 
            alignItems: "center", 
            justifyContent: "space-between",
            padding: '0.75rem',
            background: 'rgba(0, 0, 0, 0.2)',
            borderRadius: '6px',
            border: '1px solid var(--dark-elevated)'
          }}>
            {/* Vote counts always visible */}
            <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
              <div style={{ 
                display: "flex", 
                alignItems: "center", 
                gap: "0.5rem",
                padding: '0.5rem 0.75rem',
                background: 'rgba(22, 163, 74, 0.1)',
                border: '1px solid var(--status-positive)',
                borderRadius: '20px'
              }}>
                ↑
                <span style={{
                  color: "var(--status-positive)",
                  fontWeight: "bold",
                  fontFamily: 'var(--font-heading)',
                  marginLeft: '0.5rem'
                }}>{p.upvotes || 0}</span>
              </div>
              <div style={{ 
                display: "flex", 
                alignItems: "center", 
                gap: "0.5rem",
                padding: '0.5rem 0.75rem',
                background: 'rgba(220, 38, 38, 0.1)',
                border: '1px solid var(--status-negative)',
                borderRadius: '20px'
              }}>
                ↓
                <span style={{
                  color: "var(--status-negative)",
                  fontWeight: "bold",
                  fontFamily: 'var(--font-heading)',
                  marginLeft: '0.5rem'
                }}>{p.downvotes || 0}</span>
              </div>
            </div>
            
            {/* Voting buttons only for connected users */}
            {wallet && (
              <div style={{ display: "flex", gap: "0.75rem" }}>
                <button 
                  onClick={() => vote(p._id, "up")}
                  disabled={p.myVote === "up"}
                  className="artistic-btn"
                  style={{ 
                    background: p.myVote === "up" 
                      ? 'var(--gradient-secondary)' 
                      : 'rgba(22, 163, 74, 0.1)',
                    border: "2px solid var(--status-positive)",
                    color: "white",
                    padding: "0.5rem 1rem",
                    cursor: p.myVote === "up" ? "default" : "pointer",
                    fontSize: "0.8rem",
                    fontFamily: 'var(--font-heading)',
                    opacity: p.myVote === "up" ? 0.7 : 1
                  }}
                  title={p.myVote === "up" ? "You upvoted this" : "Upvote"}
                >
                  ↑ Upvote
                </button>
                <button 
                  onClick={() => vote(p._id, "down")}
                  disabled={p.myVote === "down"}
                  className="artistic-btn"
                  style={{ 
                    background: p.myVote === "down" 
                      ? 'var(--gradient-primary)' 
                      : 'rgba(220, 38, 38, 0.1)',
                    border: "2px solid var(--status-negative)",
                    color: "white",
                    padding: "0.5rem 1rem",
                    cursor: p.myVote === "down" ? "default" : "pointer",
                    fontSize: "0.8rem",
                    fontFamily: 'var(--font-heading)',
                    opacity: p.myVote === "down" ? 0.7 : 1
                  }}
                  title={p.myVote === "down" ? "You downvoted this" : "Downvote"}
                >
                  ↓ Downvote
                </button>
              </div>
            )}
            
            {/* Message for non-connected users */}
            {!wallet && (
              <div style={{
                padding: '0.5rem 1rem',
                background: 'rgba(108, 117, 125, 0.1)',
                border: '1px solid rgba(108, 117, 125, 0.3)',
                borderRadius: '20px',
                fontSize: "0.8rem",
                color: "rgba(255,255,255,0.6)",
                fontFamily: 'var(--font-mono)',
                fontStyle: "italic"
              }}>
                profile required to vote
              </div>
            )}
          </div>

          {/* Comments Section */}
          <div style={{
            marginTop: '1rem',
            borderTop: '1px solid var(--dark-elevated)',
            paddingTop: '1rem'
          }}>
            <button
              onClick={() => toggleComments(p._id)}
              className="artistic-btn"
              style={{
                background: 'rgba(37, 99, 235, 0.1)',
                border: '1px solid var(--primary-blue)',
                color: 'var(--primary-blue)',
                padding: '0.5rem 1rem',
                fontSize: '0.9rem',
                width: '100%'
              }}
            >
              {showComments[p._id] ? '▼' : '▶'} Comments {comments[p._id] ? `(${comments[p._id].length})` : ''}
            </button>

            {showComments[p._id] && (
              <div style={{ marginTop: '1rem' }}>
                {/* Add Comment Form */}
                {wallet && profile && (
                  <div style={{
                    background: 'rgba(0, 0, 0, 0.3)',
                    border: '1px solid var(--dark-elevated)',
                    borderRadius: '8px',
                    padding: '1rem',
                    marginBottom: '1rem'
                  }}>
                    <textarea
                      value={newComment[p._id] || ""}
                      onChange={(e) => setNewComment(prev => ({ ...prev, [p._id]: e.target.value }))}
                      placeholder="Write a comment..."
                      maxLength="1000"
                      rows={2}
                      style={{
                        width: '100%',
                        padding: '0.5rem',
                        background: 'rgba(0, 0, 0, 0.5)',
                        border: '1px solid var(--dark-elevated)',
                        borderRadius: '4px',
                        color: 'white',
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.9rem',
                        marginBottom: '0.5rem',
                        resize: 'vertical'
                      }}
                    />
                    <div style={{ textAlign: 'right' }}>
                      <button
                        onClick={() => submitComment(p._id)}
                        className="artistic-btn"
                        style={{
                          background: 'var(--gradient-secondary)',
                          padding: '0.5rem 1rem',
                          fontSize: '0.8rem'
                        }}
                      >
                        Post Comment
                      </button>
                    </div>
                  </div>
                )}

                {/* Comments List */}
                {comments[p._id] && comments[p._id].filter(c => !c.parentCommentId).map(comment => (
                  <div key={comment._id} style={{
                    background: 'rgba(0, 0, 0, 0.2)',
                    border: '1px solid var(--dark-elevated)',
                    borderRadius: '8px',
                    padding: '1rem',
                    marginBottom: '0.5rem'
                  }}>
                    {/* Comment Header */}
                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: '0.5rem' }}>
                      {comment.authorPhoto ? (
                        <img
                          src={comment.authorPhoto}
                          alt="Profile"
                          style={{
                            width: '30px',
                            height: '30px',
                            borderRadius: '50%',
                            objectFit: 'cover',
                            marginRight: '0.5rem'
                          }}
                          onError={(e) => e.target.style.display = 'none'}
                        />
                      ) : (
                        <div style={{
                          width: '30px',
                          height: '30px',
                          borderRadius: '50%',
                          background: 'var(--gradient-secondary)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginRight: '0.5rem',
                          fontSize: '0.8rem'
                        }}>C</div>
                      )}
                      <div>
                        <div style={{
                          fontFamily: 'var(--font-heading)',
                          color: 'var(--accent-orange)',
                          fontSize: '0.9rem',
                          fontWeight: '600'
                        }}>
                          {comment.authorName}
                        </div>
                        <div style={{
                          fontSize: '0.7rem',
                          color: 'rgba(255,255,255,0.5)',
                          fontFamily: 'var(--font-body)'
                        }}>
                          {new Date(comment.createdAt).toLocaleString()}
                        </div>
                      </div>
                    </div>

                    {/* Comment Text */}
                    <div style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.85rem',
                      lineHeight: '1.6',
                      marginBottom: '0.5rem',
                      color: 'rgba(255,255,255,0.9)'
                    }}>
                      {comment.text}
                    </div>

                    {/* Comment Votes */}
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      flexWrap: 'wrap'
                    }}>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        <button
                          onClick={() => {
                            const hasUpvoted = comment.myVote === "up";
                            if (hasUpvoted) {
                              unvoteComment(comment._id, p._id);
                            } else {
                              voteComment(comment._id, 'upvote', p._id);
                            }
                          }}
                          disabled={!wallet}
                          style={{
                            background: comment.myVote === "up"
                              ? 'rgba(22, 163, 74, 0.3)'
                              : 'rgba(22, 163, 74, 0.1)',
                            border: '1px solid var(--status-positive)',
                            color: 'var(--status-positive)',
                            padding: '0.25rem 0.5rem',
                            borderRadius: '12px',
                            fontSize: '0.75rem',
                            cursor: wallet ? 'pointer' : 'not-allowed',
                            fontFamily: 'var(--font-heading)'
                          }}
                        >
                          ↑ {comment.upvotes || 0}
                        </button>

                        <button
                          onClick={() => {
                            const hasDownvoted = comment.myVote === "down";
                            if (hasDownvoted) {
                              unvoteComment(comment._id, p._id);
                            } else {
                              voteComment(comment._id, 'downvote', p._id);
                            }
                          }}
                          disabled={!wallet}
                          style={{
                            background: comment.myVote === "down"
                              ? 'rgba(220, 38, 38, 0.3)'
                              : 'rgba(220, 38, 38, 0.1)',
                            border: '1px solid var(--status-negative)',
                            color: 'var(--status-negative)',
                            padding: '0.25rem 0.5rem',
                            borderRadius: '12px',
                            fontSize: '0.75rem',
                            cursor: wallet ? 'pointer' : 'not-allowed',
                            fontFamily: 'var(--font-heading)'
                          }}
                        >
                          ↓ {comment.downvotes || 0}
                        </button>

                        <span style={{
                          fontSize: '0.8rem',
                          color: comment.netVotes >= 0 ? 'var(--status-positive)' : 'var(--status-negative)',
                          fontWeight: 'bold',
                          marginLeft: '0.5rem'
                        }}>
                          {comment.netVotes > 0 ? '+' : ''}{comment.netVotes}
                        </span>
                      </div>

                      {wallet && profile && (
                        <button
                          onClick={() => {
                            const currentReply = replyingTo[comment._id];
                            if (currentReply === undefined) {
                              setReplyingTo(prev => ({ ...prev, [comment._id]: "" }));
                            } else {
                              setReplyingTo(prev => {
                                const next = { ...prev };
                                delete next[comment._id];
                                return next;
                              });
                            }
                          }}
                          style={{
                            background: 'rgba(37, 99, 235, 0.1)',
                            border: '1px solid var(--primary-blue)',
                            color: 'var(--primary-blue)',
                            padding: '0.25rem 0.5rem',
                            borderRadius: '12px',
                            fontSize: '0.75rem',
                            cursor: 'pointer'
                          }}
                        >
                          ↩ Reply
                        </button>
                      )}
                    </div>

                    {/* Reply Form */}
                    {replyingTo[comment._id] !== undefined && (
                      <div style={{ marginTop: '0.5rem' }}>
                        <textarea
                          value={replyingTo[comment._id]}
                          onChange={(e) => setReplyingTo(prev => ({ ...prev, [comment._id]: e.target.value }))}
                          placeholder="Write a reply..."
                          maxLength="1000"
                          rows={2}
                          style={{
                            width: '100%',
                            padding: '0.5rem',
                            background: 'rgba(0, 0, 0, 0.5)',
                            border: '1px solid var(--dark-elevated)',
                            borderRadius: '4px',
                            color: 'white',
                            fontFamily: 'var(--font-mono)',
                            fontSize: '0.8rem',
                            marginBottom: '0.5rem',
                            resize: 'vertical'
                          }}
                        />
                        <div style={{ textAlign: 'right' }}>
                          <button
                            onClick={() => submitComment(p._id, comment._id)}
                            className="artistic-btn"
                            style={{
                              background: 'var(--gradient-secondary)',
                              padding: '0.4rem 0.8rem',
                              fontSize: '0.75rem'
                            }}
                          >
                            Post Reply
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Replies */}
                    {comments[p._id].filter(r => r.parentCommentId === comment._id).map(reply => (
                      <div key={reply._id} style={{
                        marginLeft: '2rem',
                        marginTop: '0.5rem',
                        background: 'rgba(0, 0, 0, 0.3)',
                        border: '1px solid var(--dark-elevated)',
                        borderLeft: '3px solid var(--primary-blue)',
                        borderRadius: '4px',
                        padding: '0.75rem'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '0.5rem' }}>
                          {reply.authorPhoto ? (
                            <img
                              src={reply.authorPhoto}
                              alt="Profile"
                              style={{
                                width: '25px',
                                height: '25px',
                                borderRadius: '50%',
                                objectFit: 'cover',
                                marginRight: '0.5rem'
                              }}
                              onError={(e) => e.target.style.display = 'none'}
                            />
                          ) : (
                            <div style={{
                              width: '25px',
                              height: '25px',
                              borderRadius: '50%',
                              background: 'var(--gradient-secondary)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              marginRight: '0.5rem',
                              fontSize: '0.7rem'
                            }}>R</div>
                          )}
                          <div>
                            <div style={{
                              fontFamily: 'var(--font-heading)',
                              color: 'var(--accent-orange)',
                              fontSize: '0.85rem',
                              fontWeight: '600'
                            }}>
                              {reply.authorName}
                            </div>
                            <div style={{
                              fontSize: '0.65rem',
                              color: 'rgba(255,255,255,0.5)',
                              fontFamily: 'var(--font-body)'
                            }}>
                              {new Date(reply.createdAt).toLocaleString()}
                            </div>
                          </div>
                        </div>

                        <div style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.8rem',
                          lineHeight: '1.6',
                          marginBottom: '0.5rem',
                          color: 'rgba(255,255,255,0.85)'
                        }}>
                          {reply.text}
                        </div>

                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                          <button
                            onClick={() => {
                              const hasUpvoted = reply.myVote === "up";
                              if (hasUpvoted) {
                                unvoteComment(reply._id, p._id);
                              } else {
                                voteComment(reply._id, 'upvote', p._id);
                              }
                            }}
                            disabled={!wallet}
                            style={{
                              background: reply.myVote === "up"
                                ? 'rgba(22, 163, 74, 0.3)'
                                : 'rgba(22, 163, 74, 0.1)',
                              border: '1px solid var(--status-positive)',
                              color: 'var(--status-positive)',
                              padding: '0.2rem 0.4rem',
                              borderRadius: '10px',
                              fontSize: '0.7rem',
                              cursor: wallet ? 'pointer' : 'not-allowed'
                            }}
                          >
                            ↑ {reply.upvotes || 0}
                          </button>

                          <button
                            onClick={() => {
                              const hasDownvoted = reply.myVote === "down";
                              if (hasDownvoted) {
                                unvoteComment(reply._id, p._id);
                              } else {
                                voteComment(reply._id, 'downvote', p._id);
                              }
                            }}
                            disabled={!wallet}
                            style={{
                              background: reply.myVote === "down"
                                ? 'rgba(220, 38, 38, 0.3)'
                                : 'rgba(220, 38, 38, 0.1)',
                              border: '1px solid var(--status-negative)',
                              color: 'var(--status-negative)',
                              padding: '0.2rem 0.4rem',
                              borderRadius: '10px',
                              fontSize: '0.7rem',
                              cursor: wallet ? 'pointer' : 'not-allowed'
                            }}
                          >
                            ↓ {reply.downvotes || 0}
                          </button>

                          <span style={{
                            fontSize: '0.75rem',
                            color: reply.netVotes >= 0 ? 'var(--status-positive)' : 'var(--status-negative)',
                            fontWeight: 'bold',
                            marginLeft: '0.25rem'
                          }}>
                            {reply.netVotes > 0 ? '+' : ''}{reply.netVotes}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
