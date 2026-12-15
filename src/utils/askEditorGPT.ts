const FAILED = "EditorGPT couldn't reply. Try again.";

/** Sends a prompt to the server route, which holds the OpenAI key. */
export async function askEditorGPT(prompt: string): Promise<string> {
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    });
    if (res.status === 413) return "That message is too long. Send less code.";
    const data = (await res.json()) as { reply?: string; error?: string };
    return data.reply ?? data.error ?? FAILED;
  } catch {
    return FAILED;
  }
}
