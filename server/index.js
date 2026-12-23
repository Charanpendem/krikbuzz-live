import { createApp } from './app.js'

const app = await createApp()
const port = Number(process.env.PORT || 3000)
app.server.listen(port, '0.0.0.0', () => console.log('Krikbuzz Live listening on port ' + port))
for (const name of ['SIGINT', 'SIGTERM'])
  process.once(name, async () => {
    await app.close()
    process.exit(0)
  })
