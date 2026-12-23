import { $, icon, esc } from './view.js'

export function dialogs({ api, session, toast }) {
  const dialog = $('modal'),
    body = $('dialogBody')
  let recognition
  $('close').onclick = () => dialog.close()
  dialog.onclose = () => {
    recognition?.abort()
    recognition = null
  }
  dialog.onclick = (e) => {
    if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left) dialog.close()
  }
  function open(title, html) {
    $('dialogTitle').textContent = title
    body.innerHTML = html + '<div id="error" role="alert" class="error"></div>'
    if (!dialog.open) dialog.showModal()
    body.querySelector('input')?.focus()
  }
  function account(user, signup = false) {
    if (user) {
      open(
        'Your account',
        `<p><b>${esc(user.name)}</b> · ${user.role}</p><p>${esc(user.email)}</p><button class="blue full" id="logout">Sign out</button>`
      )
      $('logout').onclick = async () => {
        try {
          await api('/api/auth/logout', {})
        } catch {}
        session(null)
        dialog.close()
      }
      return
    }
    open(
      signup ? 'Create your fan account' : 'Sign in to Krikbuzz',
      `
      <p>Make predictions, climb the leaderboard and join the chat.</p>
      <form id="credentials">
        ${signup ? '<label>Display name<input name="name" autocomplete="nickname" required maxlength="40"></label>' : ''}
        <label>Email<input type="email" name="email" autocomplete="email" required maxlength="254"></label>
        <label>Password<input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="8" maxlength="128" placeholder="At least 8 characters"></label>
        <button class="blue full">${signup ? 'Create account' : 'Sign in'}</button>
      </form><button class="text" id="toggle">${signup ? 'Already registered? Sign in' : 'New here? Create an account'}</button>`
    )
    $('toggle').onclick = () => account(null, !signup)
    $('credentials').onsubmit = async (e) => {
      e.preventDefault()
      const form = e.currentTarget,
        button = form.querySelector('button'),
        error = $('error')
      button.disabled = true
      error.textContent = ''
      try {
        const data = await api(
          '/api/auth/' + (signup ? 'signup' : 'login'),
          Object.fromEntries(new FormData(form))
        )
        session(data)
        dialog.close()
        toast('Signed in as ' + data.user.name + '.')
      } catch (e) {
        error.textContent = e.message
      } finally {
        button.disabled = false
      }
    }
  }
  function ask(at) {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
    const prompts = [
      at ? 'Who was leading?' : 'Who is the top scorer?',
      'How many sixes?',
      'What is the run rate?',
      'What happened last ball?',
    ]
    open(
      at ? 'Ask at this ball' : 'Ask the match',
      `<p>${at ? 'Replay · ' + at.team + ' at ' + at.score.overs + ' overs. Later balls are excluded.' : 'Answers use recorded deliveries from the live game.'}</p>
      <div class="examples">${prompts.map((q) => '<button>' + q + '</button>').join('')}</div>
      <form class="row" id="qa"><input id="question" maxlength="250" required aria-label="Question" placeholder="Ask about the match…">
      <button type="button" id="voice" class="plain" title="Speak a question" aria-label="Speak a question">${icon('mic')}</button><button aria-label="Ask" class="blue">${icon('send')}</button></form>
      <div id="answer" role="status"></div>
      <small>Supported topics include scores, overs, wickets, boundaries, current players, target and run rates.</small>`
    )
    const field = $('question'),
      answer = $('answer'),
      error = $('error'),
      voice = $('voice'),
      form = $('qa')
    let busy = false
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (busy || !field.value.trim()) return
      busy = true
      error.textContent = ''
      answer.textContent = 'Checking the scorecard…'
      try {
        const data = await api('ask', { question: field.value.trim(), atSeq: at?.seq })
        answer.innerHTML =
          esc(data.answer) + (data.seq ? `<small>Verified through ball #${data.seq}</small>` : '')
      } catch (e) {
        answer.textContent = ''
        error.textContent = e.message
      } finally {
        busy = false
      }
    }
    body.querySelectorAll('.examples button').forEach(
      (b) =>
        (b.onclick = () => {
          if (!busy) {
            field.value = b.textContent
            form.requestSubmit()
          }
        })
    )
    voice.onclick = () => {
      if (!Speech)
        return (error.textContent =
          'Speech recognition is unavailable here. Try Chrome with microphone access, or type below.')
      recognition = new Speech()
      recognition.lang = 'en-IN'
      recognition.onstart = () => {
        voice.disabled = true
        answer.textContent = 'Listening…'
        error.textContent = ''
      }
      recognition.onresult = (e) => {
        field.value = e.results[0][0].transcript
        form.requestSubmit()
      }
      recognition.onerror = () => {
        answer.textContent = ''
        error.textContent = 'Couldn’t hear you. Check microphone access or type the question.'
      }
      recognition.onend = () => {
        voice.disabled = false
        if (answer.textContent === 'Listening…') answer.textContent = ''
      }
      try {
        recognition.start()
      } catch {
        error.textContent = 'Microphone unavailable. Please type your question.'
      }
    }
  }

  function alerts(key) {
    const active = !!(localStorage.getItem('push') || localStorage.getItem('foreground'))
    open(
      'Wicket alerts',
      `<p>${key ? 'Get a push notification for every wicket, even when the match tab is closed.' : 'Get a notification for every wicket while this tab is open. Background push is not configured.'} This simulated match runs continuously.</p>
      <button class="blue full" id="notify">${active ? 'Turn alerts off' : 'Enable wicket alerts'}</button>`
    )
    const error = $('error'),
      btn = $('notify')
    btn.onclick = async () => {
      btn.disabled = true
      try {
        if (!('Notification' in window) || !navigator.serviceWorker)
          throw Error('Notifications need a supported browser on HTTPS or localhost.')
        if (!active && (await Notification.requestPermission()) !== 'granted')
          throw Error('Allow notifications in site settings. Private windows may block them.')
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) =>
            setTimeout(() => reject(Error('Try reloading the page.')), 5000)
          ),
        ])
        if (active) {
          const sub = await reg.pushManager?.getSubscription()
          if (sub) {
            await api('push', sub.toJSON(), 'DELETE').catch(() => {})
            await sub.unsubscribe()
          }
          localStorage.removeItem('push')
          localStorage.removeItem('foreground')
        } else if (key && reg.pushManager) {
          const raw = atob(
            key.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (key.length % 4)) % 4)
          )
          const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
          })
          await api('push', sub.toJSON())
          localStorage.setItem('push', '1')
        } else localStorage.setItem('foreground', '1')
        $('alerts').innerHTML = icon(active ? 'bell' : 'bell-ring')
        dialog.close()
        toast(
          active
            ? 'Wicket alerts off.'
            : localStorage.getItem('push')
              ? 'Wicket push alerts enabled.'
              : 'Wicket alerts enabled for this tab.'
        )
      } catch (e) {
        error.textContent = e.message
      } finally {
        btn.disabled = false
      }
    }
  }
  return { account, ask, alerts }
}
