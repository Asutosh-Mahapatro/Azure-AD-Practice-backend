import { useState, useEffect } from "react";
import React from "react";
import ReactDOM from "react-dom/client";
import { PublicClientApplication } from "@azure/msal-browser";
import { MsalProvider } from "@azure/msal-react";
import App from "./App";
import { msalConfig } from "./authConfig";

const msalInstance = new PublicClientApplication(msalConfig);

function Root() {
  const [initialized, setInitialized] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    msalInstance.initialize().then(() => {
      return msalInstance.handleRedirectPromise();
    }).then(() => {
      setInitialized(true);
    }).catch((err) => {
      console.error("MSAL init error:", err);
      setError(err.message);
    });
  }, []);

  if (error) {
    return <div style={{ color: "red", padding: 20 }}>Error: {error}</div>;
  }

  if (!initialized) {
    return <div>Processing login...</div>;
  }

  return (
    <MsalProvider instance={msalInstance}>
      <App />
    </MsalProvider>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<Root />);