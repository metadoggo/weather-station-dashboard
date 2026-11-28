declare global {
  namespace App {
    interface Platform {
      env: {
        ASSETS: Fetcher;
        BACKEND?: Fetcher;
        BACKEND_URL?: string;
      };
      ctx: ExecutionContext;
    }
  }
}

export {};
