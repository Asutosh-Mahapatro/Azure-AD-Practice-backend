# Azure AD Authentication — Bug Fix & Architecture Report

## 1. Project Overview

A React SPA (single-page application) authenticates users via **Azure AD** and calls a protected **.NET Web API** backend using JWT bearer tokens.

| Component        | URL / Port              | Technology                  |
|------------------|-------------------------|-----------------------------|
| React Frontend   | `http://localhost:5173` | React + MSAL (`@azure/msal-browser`, `@azure/msal-react`) |
| Backend API      | `https://localhost:7098` | .NET 8 Web API + Microsoft.Identity.Web |
| Identity Provider | Azure AD (Tenant: `552e32d5-...`) | OAuth 2.0 / OpenID Connect |

### App Registrations in Azure AD

| Registration   | Application ID                          | Purpose |
|----------------|------------------------------------------|---------|
| SPA App        | `77c3dfa3-e138-449c-a66f-6325c966b2cd` | Frontend — acquires tokens for users |
| API App        | `ba557d08-7063-4983-92c1-37328a5966c7` | Backend — validates tokens and exposes scopes |

The frontend requests the scope `api://ba557d08-7063-4983-92c1-37328a5966c7/api.Read`. The backend validates that the token was issued for its own `ClientId` and contains the `api.Read` scope.

---

## 2. Architecture Diagram

```
┌──────────────────────┐     loginRedirect()      ┌──────────────────┐
│   React SPA          │ ═══════════════════════>  │                  │
│   localhost:5173     │                          │   Azure AD       │
│                      │ <══════════════════════  │   Login Page     │
│                      │    redirect back with    │                  │
│                      │    auth code             └──────────────────┘
│                      │
│  handleRedirectPromse│  reads auth code from URL
│  initialize()        │  exchanges for tokens
│  accounts populated  │
│                      │
│  acquireTokenSilent  │  gets access token from cache
│       │              │
│       ▼              │
│  fetch(url, Bearer)  │
│       │              │
└───────┼──────────────┘
        │
        ▼
┌──────────────────────┐
│   .NET Web API       │
│   localhost:7098     │
│                      │
│  [Authorize]         │  validates JWT via Azure AD
│  UserController/me   │  returns protected data
└──────────────────────┘
```

---

## 3. The Symptoms

Two bugs were reported:

1. **"After login popup, I see the page in the same popup"**  
   The popup window showed the React app (Login + Call API buttons) instead of closing after authentication.

2. **"Call API button is not working"**  
   Clicking it did nothing — no API call was made, no alert appeared.

---

## 4. Root Cause Analysis

### Root Cause #1 — `handleRedirectPromise()` was never called

When using MSAL's login flow (popup or redirect), Azure AD sends back an **auth code** in the URL after successful authentication. MSAL's `handleRedirectPromise()` method is the function that:

1. Reads the auth code from the URL query string or hash fragment
2. Exchanges the auth code for **ID token** and **access token**
3. Stores the account(s) in the MSAL cache
4. Returns the result so the app knows the user is authenticated

**Without calling `handleRedirectPromise()`, MSAL never processes the auth code.**  
The popup just sat there showing the app UI, and the main window never received the user's account.

### Root Cause #2 — `msalInstance.initialize()` was missing

In MSAL.js **version 3+**, `PublicClientApplication` has an asynchronous `initialize()` method that must be called before any other method (including `handleRedirectPromise`). The constructor no longer does this automatically.

Without it, calling `handleRedirectPromise()` threw:

```
BrowserAuthError: uninitialized_public_client_application
```

### Root Cause #3 — Popup cache isolation caused `no_token_request_cache_error`

The popup flow works like this:

1. Main window calls `loginPopup(loginRequest)` — MSAL stores the request in the **session cache**
2. A popup opens and navigates to Microsoft's login page
3. After login, Microsoft redirects the popup back to `http://localhost:5173`
4. The popup creates a new `msalInstance` and tries to read the cached request
5. **But the popup is a separate JavaScript context** — it cannot see the main window's session-scoped cache

This caused:

```
no_token_request_cache_error: See https://aka.ms/msal.js.errors#no_token_request_cache_error
```

### Root Cause #4 — No error handling

The Promise chain (`initialize` → `handleRedirectPromise`) had no `.catch()`. When errors occurred, `setInitialized(true)` was never called, and the app hung forever on "Processing login..." with no indication of what went wrong.

---

## 5. The Fixes Applied

### File 1: `src/main.jsx`

| Before | After | Why |
|--------|-------|-----|
| No `initialize()` call | `msalInstance.initialize().then(...)` | MSAL v3+ requires async init |
| No `handleRedirectPromise()` | `--> msalInstance.handleRedirectPromise()` | Processes auth code from URL after redirect |
| No `.catch()` | `.catch((err) => setError(err.message))` | Shows errors on screen instead of hanging |
| Inline MSAL config | Import shared `msalConfig` from `authConfig.js` | Single source of truth for config |
| App rendered immediately | Loading state via `!initialized` | Prevents rendering app before auth state is known |

### File 2: `src/App.jsx`

| Before | After | Why |
|--------|-------|-----|
| `loginPopup()` | `loginRedirect()` | Avoids popup cache isolation; uses full-page redirect instead |
| `logoutPopup()` | `logoutRedirect()` | Consistent with redirect flow |
| Always showed both buttons | Conditional render via `useIsAuthenticated()` | Only shows Login when unauthenticated; only shows Call API when authenticated |
| No user info shown | Displays `accounts[0]?.username` | Visual confirmation that auth worked |

### File 3: `src/authConfig.js`

| Before | After | Why |
|--------|-------|-----|
| No `cache` config | `cache: { cacheLocation: "localStorage" }` | `localStorage` persists across page reloads and is visible in the redirect flow |

---

## 6. How the Redirect Flow Works Now (Step by Step)

```
Step 1 ── User clicks "Login" button
         → App calls instance.loginRedirect(loginRequest)
         → MSAL redirects browser to Azure AD login:
             https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/authorize?...
         → User sees Microsoft login page

Step 2 ── User enters credentials and authenticates
         → Azure AD validates identity
         → Azure AD redirects browser back to redirectUri:
             http://localhost:5173#code=abc123&state=xyz...

Step 3 ── Browser loads the React SPA fresh
         → main.jsx runs:
             a. Creates PublicClientApplication(msalConfig)
             b. Calls msalInstance.initialize()          ← MSAL ready
             c. Calls msalInstance.handleRedirectPromise() ← reads auth code
             d. MSAL exchanges auth code for ID token + access token
             e. MSAL stores account in localStorage cache
             f. Promise resolves → setInitialized(true)
         → "Processing login..." disappears
         → App renders with MsalProvider → accounts populated

Step 4 ── App shows: "Logged in as: user@domain.com"
         + Logout button + Call API button

Step 5 ── User clicks "Call API"
         → App calls instance.acquireTokenSilent({
               scopes: ["api://ba557d08-.../api.Read"],
               account: accounts[0]
           })
         → MSAL finds a valid access token in cache (or refreshes it silently)
         → Token returned

Step 6 ── App calls:
         fetch("https://localhost:7098/api/user/me", {
             headers: { Authorization: "Bearer {accessToken}" }
         })

Step 7 ── Backend API receives the request
         → [Authorize] attribute triggers JWT validation middleware
         → Middleware:
             a. Reads the Bearer token
             b. Validates signature using Azure AD public keys
             c. Checks issuer (your tenant), audience (api ClientId), and scopes
             d. Sets User.Identity with claims from the token
         → UserController.Me() runs:
             return Ok({ Message: "Protected API reached", Name: "..." })
         → API returns JSON response

Step 8 ── Frontend receives the response
         → Logs to console
         → Shows alert with the data
```

---

## 7. Key Files After Fix

### `src/authConfig.js`

```js
export const msalConfig = {
  auth: {
    clientId: "77c3dfa3-e138-449c-a66f-6325c966b2cd",
    authority: "https://login.microsoftonline.com/552e32d5-77a7-4154-9a43-0f714db0dfcf",
    redirectUri: "http://localhost:5173"
  },
  cache: {
    cacheLocation: "localStorage"
  }
};

export const loginRequest = {
  scopes: ["api://ba557d08-7063-4983-92c1-37328a5966c7/api.Read"]
};
```

### `src/main.jsx`

```jsx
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
    msalInstance.initialize()
      .then(() => msalInstance.handleRedirectPromise())
      .then(() => setInitialized(true))
      .catch((err) => {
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
```

### `src/App.jsx`

```jsx
import { useMsal, useIsAuthenticated } from "@azure/msal-react";
import { loginRequest } from "./authConfig";

function App() {
  const { instance, accounts } = useMsal();
  const isAuthenticated = useIsAuthenticated();

  const login = async () => {
    await instance.loginRedirect(loginRequest);
  };

  const logout = async () => {
    await instance.logoutRedirect();
  };

  const callApi = async () => {
    const response = await instance.acquireTokenSilent({
      ...loginRequest,
      account: accounts[0]
    });

    const apiResponse = await fetch(
      "https://localhost:7098/api/user/me",
      {
        headers: {
          Authorization: `Bearer ${response.accessToken}`
        }
      }
    );

    const data = await apiResponse.json();
    alert(JSON.stringify(data));
  };

  return (
    <div>
      <h1>Azure AD Demo</h1>

      {isAuthenticated ? (
        <>
          <p>Logged in as: {accounts[0]?.username}</p>
          <button onClick={logout}>Logout</button>
          <button onClick={callApi}>Call API</button>
        </>
      ) : (
        <button onClick={login}>Login</button>
      )}
    </div>
  );
}

export default App;
```

### `Controllers/UserController.cs`

```csharp
[ApiController]
[Route("api/[controller]")]
public class UserController : ControllerBase
{
    [Authorize]
    [HttpGet("me")]
    public IActionResult Me()
    {
        var name = User.FindFirst(ClaimTypes.Name)?.Value;

        return Ok(new
        {
            Message = "Protected API reached",
            Name = name
        });
    }
}
```

---

## 8. Interview Answer

> **"Tell me about a time you fixed an authentication issue."**

> "In a recent project, I was integrating **Azure AD authentication** between a **React SPA** (using MSAL) and a **.NET Web API**. Two bugs were reported: after login, the popup showed the app UI instead of closing, and the Call API button did nothing."
>
> "**Root cause:** The app was using `loginPopup()` but never called `handleRedirectPromise()`. When Microsoft redirects back after auth, `handleRedirectPromise()` is what reads the auth code, exchanges it for tokens, and stores the account. Without it, MSAL never processed the response — the popup just sat there, and the main window had no user data."
>
> "There were **three issues total**:"
>
> "1. **Missing `handleRedirectPromise()`** — the popup redirected back with the auth code, but nobody processed it"
>
> "2. **Missing `initialize()`** — MSAL v3+ requires async initialization before any method call"
>
> "3. **Popup cache isolation** — the popup window couldn't see the main window's MSAL cache, causing `no_token_request_cache_error`"
>
> "**My fix:** I switched from `loginPopup` to `loginRedirect`. The redirect flow is more reliable because after login, the browser fully reloads the app at the redirect URI. On that fresh load, `handleRedirectPromise()` runs in the **same** JavaScript context that renders the rest of the app — no cache isolation problem. I also added `msalInstance.initialize()` before `handleRedirectPromise()`, set `cacheLocation: 'localStorage'` for persistence across reloads, and added proper error handling."
>
> "**Result:** The login flow now works end-to-end. The user clicks Login, authenticates on Microsoft's page, gets redirected back, the app picks up the tokens automatically, and the Call API button successfully fetches protected data from the backend."
