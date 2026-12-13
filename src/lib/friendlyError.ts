export function friendlyError(error: unknown, fallback = "Something went wrong. Please try again.") {
  console.error(error); // full detail stays in the console

  const message = (error as { message?: string } | null)?.message ?? String(error);
  if (!navigator.onLine || /failed to fetch|networkerror|load failed/i.test(message)) {
    return "Can't connect. Check your internet and try again.";
  }
  return fallback;
}