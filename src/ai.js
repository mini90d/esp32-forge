export const providers = {
  openai: { model: 'gpt-4.1-mini' },
  anthropic: { model: 'claude-haiku-4-5' },
};

export async function askAI(provider, key, model, board, prompt, current) {
  const anthropic = provider === 'anthropic';
  const input = [
    'Help a beginner build an Arduino C++ sketch for ESP32. Return a complete sketch in one fenced cpp code block and a short explanation.',
    `Board: ${board.name}. ${board.notes}`,
    `Request: ${prompt}`,
    `Current sketch:\n${current}`,
  ].join('\n\n');
  const response = await fetch(anthropic ? 'https://api.anthropic.com/v1/messages' : 'https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(anthropic ? {
        'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
      } : { Authorization: `Bearer ${key}` }),
    },
    body: JSON.stringify({ model, ...(anthropic ? { max_tokens: 4096 } : {}), messages: [{ role: 'user', content: input }] }),
    signal: AbortSignal.timeout(90_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Provider rejected the request (HTTP ${response.status}). Check your key, model and account limits.`);
  const answer = anthropic ? result.content?.map((part) => part.text || '').join('') : result.choices?.[0]?.message?.content;
  if (!answer) throw new Error('The provider returned no text.');
  return answer;
}

export const suggestedCode = (answer) => /(?:^|\n)```(?:cpp|c\+\+|arduino|ino)?[^\S\n]*\r?\n([\s\S]*?)\r?\n```/i.exec(answer)?.[1] || '';
