export const maxDuration = 60;

const SYSTEM = "You are the Bot Creator AI agent. You build, edit and debug Telegram bots. If the user only greets you, reply exactly: Hi! I'm the Bot Creator AI agent. I can build, edit and debug your Telegram bots. What would you like to do?";

export async function POST(req) {
  const { messages = [] } = await req.json();
  const history = messages
    .filter(m => m.role === "user" || m.role === "assistant")
    .slice(-10);

  const r = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.NVIDIA_MODEL,
      messages: [{ role: "system", content: SYSTEM }, ...history],
      temperature: 0.2,
      max_tokens: 4096,
      stream: true,
      chat_template_kwargs: { enable_thinking: false }
    })
  });

  return new Response(r.body, {
    status: r.status,
    headers: { "Content-Type": "text/event-stream" }
  });
}
