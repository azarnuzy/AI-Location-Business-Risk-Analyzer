export const createLogger = (contextName: string) => {
  const prefix = `[${contextName}]`;
  
  return {
    info: (message: string) => {
      console.log(`${prefix} ℹ️  ${message}`);
    },
    success: (message: string) => {
      console.log(`${prefix} ✅ ${message}`);
    },
    warn: (message: string) => {
      console.warn(`${prefix} ⚠️  ${message}`);
    },
    error: (message: string, error?: any) => {
      if (error) {
        console.error(`${prefix} ❌ ${message}`, error);
      } else {
        console.error(`${prefix} ❌ ${message}`);
      }
    },
  };
};

export const globalLogger = createLogger("App");
