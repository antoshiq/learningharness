"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "./ui";

interface SpeechRecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

/**
 * Quiet browser Web Speech API microphone button (ru-RU).
 * Appends dictated Russian speech into any text answer without cluttering the UI.
 * Hides itself cleanly if the browser has no SpeechRecognition support.
 */
export function VoiceInputButton({ onText, disabled }: { onText: (spoken: string) => void; disabled?: boolean }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecLike | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => {
      try {
        recRef.current?.stop();
      } catch {}
    };
  }, []);

  if (!supported) return null;

  const toggle = () => {
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {}
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "ru-RU";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      let chunk = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i]?.isFinal) chunk += e.results[i][0].transcript + " ";
      }
      const clean = chunk.trim();
      if (clean) onTextRef.current(clean);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  return (
    <Button
      small
      variant={listening ? "primary" : "ghost"}
      disabled={disabled}
      onClick={toggle}
      aria-pressed={listening}
      title={listening ? "Остановить голосовую диктовку" : "Надиктовать ответ голосом (ru-RU)"}
    >
      <Icon name="chat" size={13} />
      {listening ? "Слушаю… (стоп)" : "Голосом"}
    </Button>
  );
}
