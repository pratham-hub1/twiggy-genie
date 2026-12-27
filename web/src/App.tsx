import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chat } from "./Chat.js";
import { Profile } from "./Profile.js";
import { Approval } from "./Approval.js";
import { SafetyReview } from "./SafetyReview.js";
import type { Profile as Preferences } from "../../server/values.js";
import { api } from "./api.js";
import "./style.css";
import { Choose, McpDashboard } from "./Connect.js";
import "./connect.css";

function screen() {
  return location.hash === "#genie"
    ? "genie"
    : location.hash === "#mcp"
      ? "mcp"
      : "home";
}

function App() {
  const [page, setPage] = useState(screen);
  const [sync] = useState(() =>
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("twiggy-account")
      : null,
  );
  const special = /^\/(approve|safety)\//.test(location.pathname);
  function go(next: "genie" | "mcp") {
    edit(false);
    location.hash = next;
  }
  useEffect(() => {
    function changed() {
      edit(false);
      setPage(screen());
      window.scrollTo(0, 0);
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) location.reload();
    }

    if (sync) sync.onmessage = () => location.reload();
    window.addEventListener("hashchange", changed);
    window.addEventListener("pageshow", restore);
    return () => {
      sync?.close();
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("pageshow", restore);
    };
  }, [sync]);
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
      <header className={user ? "signed" : ""}>
        <div className="brand">
          <i>✦</i> Twiggy <em>Genie</em>
        </div>
        {mode === "offline" && <small className="tag">Offline demo</small>}
        {user && !special && (
          <div className="mode-switch" role="group" aria-label="Ordering mode">
            <button
              aria-pressed={!editing && page === "mcp"}
              onClick={() => go("mcp")}
            >
              MCP
            </button>
            <button
              aria-pressed={!editing && page === "genie"}
              onClick={() => go("genie")}
            >
              Genie
            </button>
          </div>
        )}
        {user && (
          <nav>
            <button className="quiet" onClick={() => edit(!editing)}>
              {editing ? "Back" : user.city + " · Profile"}
            </button>
            <button
              className="quiet"
              onClick={async () => {
                await api("auth/logout", {});
                sync?.postMessage("changed");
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
          <Profile
            onDone={() => {
              sync?.postMessage("changed");
              history.replaceState(null, "", location.pathname);
              setPage("home");
              void load();
            }}
          />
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
      ) : page === "genie" ? (
        <Chat />
      ) : page === "mcp" ? (
        <McpDashboard />
      ) : (
        <Choose go={go} />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
