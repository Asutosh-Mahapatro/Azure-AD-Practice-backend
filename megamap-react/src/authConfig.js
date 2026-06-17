export const msalConfig = {
  auth: {
    clientId: "77c3dfa3-e138-449c-a66f-6325c966b2cd",
    authority:
      "https://login.microsoftonline.com/552e32d5-77a7-4154-9a43-0f714db0dfcf",
    redirectUri: "http://localhost:5173"
  },
  cache: {
    cacheLocation: "localStorage"
  }
};

export const loginRequest = {
  scopes: [
    "api://ba557d08-7063-4983-92c1-37328a5966c7/api.Read"
  ]
};