const http = require('node:http')

const port = Number(process.env.MOCK_AI_PORT || 9340)
const receivedRequests = []
const response = [
  '### FILE: generated/App.java\n',
  '```java\n',
  'public class App { public static void main(String[] args) { System.out.println("AI Java"); } }\n',
  '```\n',
  '### FILE: generated/client.py\n',
  '```python\n',
  'print("AI Python")\n',
  '```\n',
].join('')

const server = http.createServer(async (request, responseStream) => {
  if (request.method === 'GET' && request.url === '/requests') {
    responseStream.writeHead(200, { 'Content-Type': 'application/json' })
    responseStream.end(JSON.stringify(receivedRequests))
    return
  }
  if (request.method !== 'POST') {
    responseStream.writeHead(405).end()
    return
  }

  let body = ''
  for await (const chunk of request) body += chunk.toString('utf8')
  if (!body.includes('stream') || !body.includes('messages')) {
    responseStream.writeHead(400, { 'Content-Type': 'application/json' })
    responseStream.end(JSON.stringify({ error: { message: 'bad request' } }))
    return
  }
  const payload = JSON.parse(body)
  receivedRequests.push({ messages: payload.messages || [] })
  if (payload.stream === false) {
    responseStream.writeHead(200, { 'Content-Type': 'application/json' })
    responseStream.end(
      JSON.stringify({
        model: payload.model,
        choices: [{ message: { content: 'OK' } }],
      }),
    )
    return
  }

  responseStream.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  for (let index = 0; index < response.length; index += 18) {
    const content = response.slice(index, index + 18)
    responseStream.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { content } }],
      })}\n\n`,
    )
    await new Promise((resolve) => setTimeout(resolve, 18))
  }
  responseStream.write('data: [DONE]\n\n')
  responseStream.end()
})

server.listen(port, '127.0.0.1', () => {
  console.log(`MOCK_AI_READY http://127.0.0.1:${port}/chat/completions`)
})
