// Only the desktop entry point installs these capabilities, before loading server.mjs.
// They cannot be enabled via HTTP or an environment file.
export let desktopContext;

export async function createDesktopBackend(context) {
  if (desktopContext || !context?.dataRoot) throw new Error("Invalid desktop context");
  desktopContext = context;
  const { handleRequest } = await import("../server.mjs");
  return handleRequest;
}
