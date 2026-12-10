import { cn, haptic, host, Popover, PopoverContent, PopoverTrigger } from '@hermes/plugin-sdk'
import { useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'gralk'
const RELAY = 'ws://127.0.0.1:8787/ws'
const RATE = 24000

function pcm16ToBase64(int16) {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToPcm16(data) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Int16Array(bytes.buffer)
}

function downsample(input, fromRate) {
  if (fromRate === RATE) return input
  const ratio = fromRate / RATE
  const length = Math.floor(input.length / ratio)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = start; j < end; j += 1) {
      sum += input[j]
      count += 1
    }
    out[i] = count ? sum / count : 0
  }
  return out
}

function floatsToPcm16(input) {
  const pcm = new Int16Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]))
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return pcm
}

let session = null

function GralkButton() {
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('Gralk')
  const [detail, setDetail] = useState('The microphone stays in this app. Listen starts the SuperGrok line.')
  return jsxs(Popover, {
    open,
    onOpenChange: setOpen,
    children: [
      jsx(PopoverTrigger, {
        className: cn(
          'inline-flex h-7 items-center rounded-md px-2 text-[0.6875rem]',
          'text-(--ui-text-secondary) hover:bg-(--chrome-action-hover) hover:text-foreground'
        ),
        type: 'button',
        'aria-label': 'Open Gralk',
        onClick: () => haptic('tap'),
        children: label
      }),
      jsxs(PopoverContent, {
        side: 'top',
        align: 'end',
        'aria-label': 'Gralk',
        onOpenAutoFocus: event => event.preventDefault(),
        onFocusOutside: event => event.preventDefault(),
        children: [
          jsx('p', { className: 'text-sm font-medium', children: 'Gralk' }),
          jsx('p', { className: 'mt-1 text-[0.75rem] text-(--ui-text-secondary)', children: detail }),
          jsx('button', {
            type: 'button',
            className: cn(
              'mt-3 inline-flex h-8 items-center rounded-md px-3 text-[0.75rem]',
              'bg-(--ui-accent) text-(--ui-accent-foreground)'
            ),
            onClick: () => {
              haptic('tap')
              toggle(setLabel, setDetail)
            },
            children: session ? 'Stop' : 'Listen'
          })
        ]
      })
    ]
  })
}

async function toggle(setLabel, setDetail) {
  if (session) {
    await stop()
    setLabel('Gralk')
    setDetail('Stopped. Listen starts it again.')
    return
  }
  setLabel('…')
  setDetail('Opening the microphone and the SuperGrok line.')
  try {
    session = await start(setLabel, setDetail)
  } catch (error) {
    session = null
    setLabel('Gralk')
    const message = error instanceof Error ? error.message : 'Gralk failed to start'
    setDetail(message)
    host.notify({ kind: 'error', message })
  }
}

async function start(setLabel, setDetail) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    video: false
  })
  const audio = new AudioContext()
  await audio.resume()
  const socket = new WebSocket(RELAY)
  const player = createPlayer(audio)
  const state = { stream, audio, socket, player, stopped: false, setLabel }

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gralk relay is not running on this Mac. In Terminal: hermes gralk')), 8000)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve()
    })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('Could not reach Gralk on this Mac. In Terminal: hermes gralk'))
    })
  })

  socket.addEventListener('message', (event) => {
    let msg
    try { msg = JSON.parse(event.data) } catch { return }
    if (msg.type === 'relay.ready') {
      state.setLabel('Live')
      setDetail('Listening. Say one short sentence. A level should move, then words should appear here.')
      host.notify({ kind: 'info', message: 'Gralk is listening' })
    } else if (msg.type === 'input_audio_buffer.speech_started') {
      showLevel = false
      player.flush()
      setDetail('Heard you.')
    } else if (msg.type === 'response.output_audio_transcript.delta' && msg.delta) {
      setDetail(msg.delta)
    } else if (msg.type === 'relay.error') {
      host.notify({ kind: 'error', message: 'Gralk: ' + (msg.detail || 'failed') })
    } else if (msg.type === 'response.output_audio.delta' && msg.delta) {
      player.enqueue(base64ToPcm16(msg.delta))
    }
  })
  socket.addEventListener('close', () => {
    if (!state.stopped) state.setLabel('Gralk')
  })

  const source = audio.createMediaStreamSource(stream)
  const processor = audio.createScriptProcessor(4096, 1, 1)
  const mute = audio.createGain()
  mute.gain.value = 0.0001
  let levelTick = 0
  let showLevel = true
  processor.onaudioprocess = (event) => {
    if (socket.readyState !== WebSocket.OPEN) return
    const raw = event.inputBuffer.getChannelData(0)
    const input = downsample(raw, audio.sampleRate)
    if (showLevel) {
      let peak = 0
      for (let i = 0; i < raw.length; i += 32) peak = Math.max(peak, Math.abs(raw[i]))
      levelTick += 1
      if (levelTick % 8 === 0) setDetail(peak > 0.02 ? 'Mic is hot. Keep talking.' : 'Mic is quiet. Speak closer, or check the Mac input.')
    }
    socket.send(JSON.stringify({
      type: 'input_audio_buffer.append',
      audio: pcm16ToBase64(floatsToPcm16(input))
    }))
  }
  source.connect(processor)
  processor.connect(mute)
  mute.connect(audio.destination)
  state.source = source
  state.processor = processor
  state.setLabel('Live')
  return state
}

function createPlayer(audio) {
  let nextAt = 0
  const nodes = new Set()
  return {
    enqueue(int16) {
      const floats = new Float32Array(int16.length)
      for (let i = 0; i < int16.length; i += 1) floats[i] = int16[i] / 0x8000
      const buffer = audio.createBuffer(1, floats.length, RATE)
      buffer.copyToChannel(floats, 0)
      const node = audio.createBufferSource()
      node.buffer = buffer
      node.connect(audio.destination)
      const startAt = Math.max(audio.currentTime + 0.02, nextAt)
      node.start(startAt)
      nextAt = startAt + buffer.duration
      nodes.add(node)
      node.onended = () => nodes.delete(node)
    },
    flush() {
      for (const node of nodes) {
        try { node.stop() } catch { /* already ended */ }
      }
      nodes.clear()
      nextAt = 0
    }
  }
}

async function stop() {
  const current = session
  session = null
  if (!current) return
  current.stopped = true
  try { current.processor.disconnect() } catch { /* closed */ }
  try { current.source.disconnect() } catch { /* closed */ }
  current.stream.getTracks().forEach(track => track.stop())
  current.player.flush()
  if (current.socket.readyState === WebSocket.OPEN) current.socket.close()
  await current.audio.close()
}

export default {
  id: ID,
  name: 'Gralk',
  description: 'App microphone to Grok voice on the SuperGrok login.',
  register(ctx) {
    ctx.register({
      id: 'gralk',
      area: 'composer.actions',
      order: 46,
      render: () => jsx(GralkButton, {})
    })
  }
}
