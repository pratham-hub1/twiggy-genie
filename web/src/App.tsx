import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chat } from "./Chat.js";
import { Profile } from "./Profile.js";
import { Approval } from "./Approval.js";
import { SafetyReview } from "./SafetyReview.js";
import type { Profile as Preferences } from "../../server/values.js";
import { api } from "./api.js";
import "./style.css";
function App() {
  const [user, set] = useState<Preferences | null>(),
    [editing, edit] = useState(false),
    [mode, setMode] = useState("");
  const load = () =>
    api<Preferences>("profile")
      .then(set)
      .catch(() => set(null));
  useEffect(() => {
    void load();
    void api<{ mode: string }>("mode").then((r) => setMode(r.mode));
  }, []);
  const approval = location.pathname.match(/^\/approve\/([\w-]+)$/)?.[1];
  const safety = location.pathname.match(/^\/safety\/([\w-]+)$/)?.[1];
  return (
    <>
      <header>
        <div className="brand">
          <i>✦</i> Twiggy <em>Genie</em>
        </div>
        {mode === "offline" && <small className="tag">Offline demo</small>}
        {user && (
          <nav>
            <button className="quiet" onClick={() => edit(!editing)}>
              {editing ? "Back" : user.city + " · Profile"}
            </button>
            <button
              className="quiet"
              onClick={async () => {
                await api("auth/logout", {});
                location.reload();
              }}
            >
              Sign out
            </button>
          </nav>
        )}
      </header>
      {user === undefined ? null : !user ? (
        <main className="landing">
          <div className="hero">
            <small>YOUR FOOD ASSISTANT</small>
            <h1>
              Tell me what
              <br />
              you’re <em>craving.</em>
            </h1>
            <p>
              From a spicy lunch under ₹300 to a late-night dosa, find dishes
              that fit your plans.
            </p>
            <img src="/bowl.svg" alt="A bowl of noodles, herbs and chilli" />
          </div>
          <Profile onDone={load} />
        </main>
      ) : editing ? (
        <Profile
          profile={user}
          onDone={() => {
            void load();
            edit(false);
          }}
        />
      ) : safety ? (
        <SafetyReview id={safety} />
      ) : approval ? (
        <Approval id={approval} />
      ) : (
        <Chat />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
