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

    const token = response.accessToken;

    const apiResponse = await fetch(
      "https://localhost:7098/api/user/me",
      {
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    );

    const data = await apiResponse.json();

    console.log(data);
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