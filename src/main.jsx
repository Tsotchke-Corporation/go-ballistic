import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";

// Added by the stale-bundle recovery in index.html. Keep it out of invites.
const here = new URL(window.location.href);
if (here.searchParams.has("fresh")) {
  here.searchParams.delete("fresh");
  window.history.replaceState(null, "", here);
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
