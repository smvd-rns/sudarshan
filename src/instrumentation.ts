export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const queryExec = await import('./lib/query-executor');
    const authServer = await import('./lib/auth-server');
    (globalThis as Record<string, unknown>).__sudarshanServer = {
      executeLocalQuery: queryExec.executeLocalQuery,
      executeLocalRpc: queryExec.executeLocalRpc,
      verifyPasswordLogin: authServer.verifyPasswordLogin,
      createLocalUser: authServer.createLocalUser,
      createSessionForUser: authServer.createSessionForUser,
      getSessionFromToken: authServer.getSessionFromToken,
      listLocalUsers: authServer.listLocalUsers,
      deleteLocalUser: authServer.deleteLocalUser,
    };
  }
}
