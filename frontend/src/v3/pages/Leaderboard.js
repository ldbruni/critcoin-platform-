// Leaderboard: the three works that received the most, for each project.
import React, { useEffect, useState } from "react";
import { BASE, Face, LoadFailed, Page } from "../common";
import Picture, { useInvestments } from "../Picture";
import Work from "../Work";

const PLACE = ["First", "Second", "Third"];

export default function Leaderboard() {
  const [leaderboard, setLeaderboard] = useState(null);
  const [failed, setFailed] = useState(false);
  const [investments] = useInvestments(true, false);

  const load = async () => {
    setFailed(false);
    try {
      const res = await fetch(`${BASE}/projects/leaderboard/top`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setLeaderboard(await res.json());
    } catch (err) {
      console.error("Leaderboard fetch error:", err);
      setFailed(true);
    }
  };
  useEffect(() => { load(); }, []);

  const rounds = [1, 2, 3, 4, 5].filter((n) => leaderboard?.[`project${n}`]?.length);
  return (
    <Page title="Leaderboard" aside={<p>The three works that received the most CritCoin in each project.</p>}>
      {failed ? <LoadFailed what="the leaderboard" onRetry={load} />
        : !leaderboard ? <p className="blank" role="status">Loading the leaderboard…</p>
        : !rounds.length ? (
          <div className="blank">
            <Work id="empty" investments={[]} />
            <p>No projects submitted yet. Be the first!</p>
            <p><a href="/projects">Submit your project</a></p>
          </div>
        ) : rounds.map((n) => (
          <section key={n} className="round">
            <h2 className="numbered">Project {n}</h2>
            <ol className="podium">
              {leaderboard[`project${n}`].map((project, i) => (
                <li key={project._id}>
                  <Picture project={project} investments={investments} sizes="(max-width: 719px) 92vw, 460px" />
                  <div className="legend">
                    <div>
                      <p className="small soft">{PLACE[i]}</p>
                      <h3>{project.title}</h3>
                      <p className="maker"><Face src={project.authorPhoto} name={project.authorName} size={28} /><span>{project.authorName}</span></p>
                    </div>
                    <p className="value"><b>{(project.totalReceived || 0).toLocaleString()}</b><span>CritCoin</span></p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))}
    </Page>
  );
}
