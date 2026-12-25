import ReactDOM from "react-dom/client";
import App from "./App";

// Suppress the default browser right-click context menu everywhere in the app
window.addEventListener("contextmenu", (e) => {
  e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <App />
);
