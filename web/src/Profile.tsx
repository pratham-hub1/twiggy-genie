import { useState, type FormEvent } from "react";
import { api } from "./api.js";
import type { Profile as Preferences } from "../../server/values.js";
export function Profile({
  profile,
  onDone,
}: {
  profile?: Preferences;
  onDone: () => void;
}) {
  const [login, setLogin] = useState(
    Boolean(!profile && location.pathname.startsWith("/approve/")),
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [token, setToken] = useState("");
  const [position, setPosition] = useState<Preferences["coordinates"]>();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    setBusy(true);
    setError("");
    try {
      const data = login
        ? values
        : {
            ...values,
            allergens: values.allergens
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
            budget: Number(values.budget),
            coordinates: position,
          };
      await api(
        profile ? "profile" : login ? "auth/login" : "auth/signup",
        data,
        profile ? "PATCH" : "POST",
      );
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="form card" onSubmit={submit}>
      <h2>
        {profile
          ? "Delivery preferences"
          : login
            ? "Welcome back"
            : "Your first order"}
      </h2>
      <p>
        {login
          ? "Sign in to your Twiggy account."
          : "We check your diet and allergens before adding a dish."}
      </p>
      {!profile && (
        <>
          <label>
            Email
            <input required type="email" name="email" autoComplete="email" />
          </label>
          <label>
            Password
            <input
              required
              type="password"
              name="password"
              minLength={10}
              autoComplete={login ? "current-password" : "new-password"}
              placeholder="At least 10 characters"
            />
          </label>
        </>
      )}
      {!login && (
        <>
          <label>
            Delivery address
            <input
              required
              name="address"
              defaultValue={profile?.address}
              onChange={() => setPosition(undefined)}
              placeholder="House, street and neighbourhood"
            />
          </label>
          <div className="pair">
            <label>
              City
              <select
                name="city"
                defaultValue={profile?.city}
                onChange={() => setPosition(undefined)}
              >
                {[
                  "Bengaluru",
                  "Chennai",
                  "Delhi",
                  "Hyderabad",
                  "Mumbai",
                  "Pune",
                ].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Diet
              <select name="diet" defaultValue={profile?.diet}>
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-vegetarian</option>
              </select>
            </label>
          </div>
          <div className="pair">
            <label>
              Allergens
              <input
                name="allergens"
                placeholder="Peanut, dairy"
                defaultValue={profile?.allergens.join(", ")}
              />
            </label>
            <label>
              Default budget (₹)
              <input
                name="budget"
                type="number"
                min="0"
                step="0.01"
                required
                defaultValue={profile?.budget ?? 500}
              />
            </label>
          </div>
          {profile && (
            <button
              type="button"
              className="quiet"
              onClick={() =>
                navigator.geolocation.getCurrentPosition(
                  ({ coords }) => {
                    if (confirm("Use this location for the current address?"))
                      setPosition({
                        lat: coords.latitude,
                        lng: coords.longitude,
                      });
                  },
                  () =>
                    setError(
                      "Location unavailable. City estimate is still available.",
                    ),
                )
              }
            >
              {position ? "Location confirmed" : "Use my current location"}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>
        {profile ? "Save preferences" : login ? "Sign in" : "Create account"}
      </button>
      {!profile ? (
        <button
          className="quiet"
          type="button"
          onClick={() => {
            setLogin(!login);
            setError("");
          }}
        >
          {login
            ? "New to Twiggy? Create account"
            : "Already registered? Sign in"}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="quiet"
            onClick={async () =>
              setToken(
                (await api<{ token: string }>("auth/mcp-token", {})).token,
              )
            }
          >
            Generate private MCP token
          </button>
          {token && (
            <label>
              Keep private · expires in 24 hours
              <input
                readOnly
                value={token}
                onClick={(e) => e.currentTarget.select()}
              />
            </label>
          )}
        </>
      )}
    </form>
  );
}
