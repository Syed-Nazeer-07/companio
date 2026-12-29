import React, { useState, useLayoutEffect, useEffect, useRef, useCallback } from 'react';
import { AppSettings, CharacterReactionId, CharacterState, TaskPlan } from '../../types';
import { CharacterRenderer } from '../characters/CharacterRenderer';
import { SpeechBubble } from './SpeechBubble';
import { CompactInput } from './CompactInput';
import { ActionApprovalDialog } from './ActionApprovalDialog';
import { agentEngine } from '../../services/agentEngine';
import { speechService } from '../../services/speechService';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { dbService } from '../../services/dbService';
import { requiresActionReview } from '../../services/actionApprovalPolicy';
import { friendlyReply, spokenText } from '../../services/friendlyReply';
import { deriveHistorySuggestions } from '../../services/commandSuggestions';
import { GripHorizontal, Moon, Settings, X, Power, Timer, Bell, Pin, Trash2, Copy } from 'lucide-react';
import { parseCompanionCommand } from '../../services/companionCommands';
import { shouldAutoSubmitVoice, canonicalBasicVoiceCommand } from '../../services/voiceAutoSend';
import { createSentenceSpeechBuffer } from '../../services/streamingSpeechQueue';
import { ChatScreen } from '../chat/ChatScreen';
import { startWakeListener } from '../../services/wakeWord';
import { LocalWhisperRecorder } from '../../services/whisperRecorder';
import { remainingSteps } from '../../services/failureRecovery';
import { REWRITE_PROMPT } from '../../services/webCommandParser';

interface Props {
  settings: AppSettings;
  onOpenDashboard: () => void;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  /** "chat" is the full-page screen in the Control Center; it shares all request handling. */
  variant?: 'overlay' | 'chat';
  isActive?: boolean;
}

export const DesktopCompanionOverlay: React.FC<Props> = ({
  settings,
  onOpenDashboard,
  onUpdateSettings,
  variant = 'overlay',
  isActive = true
}) => {
  const isChat = variant === 'chat';
  const [turnStartedAt, setTurnStartedAt] = useState(0);
  const [characterState, setCharacterState] = useState<CharacterState>('idle');
  const [reactionId, setReactionId] = useState<CharacterReactionId>('idle');
  const [bubbleText, setBubbleText] = useState<string>('');
  const [activePlan, setActivePlan] = useState<TaskPlan | null>(null);
  const [pendingApproval, setPendingApproval] = useState<TaskPlan | null>(null);
  const approvalResolverRef = useRef<((approved: boolean) => void) | null>(null);
  const [isInputOpen, setIsInputOpen] = useState<boolean>(isChat);
  const [isListeningVoice, setIsListeningVoice] = useState<boolean>(false);
  const [isFinishingVoice, setIsFinishingVoice] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState<string | null>(null);
  const [voiceAlternatives, setVoiceAlternatives] = useState<string[]>([]);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [isCapturingScreen, setIsCapturingScreen] = useState<boolean>(false);
  const [screenContextSummary, setScreenContextSummary] = useState<{ processName: string; windowTitle: string; stale?: boolean; sourceLabel?: string } | null>(null);
  const [isSleeping, setIsSleeping] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [incomingDraft, setIncomingDraft] = useState<{ text: string } | null>(null);
  const characterMode = settings.overlay.appearance === 'character';
  const [isClosing, setIsClosing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [historySuggestions, setHistorySuggestions] = useState<string[]>([]);
  const [autocompleteItems, setAutocompleteItems] = useState<{ workspaces: string[]; routines: string[]; apps: string[] }>({ workspaces: [], routines: [], apps: [] });
  const [clipDrawerOpen, setClipDrawerOpen] = useState(false);
  const [clipStatus, setClipStatus] = useState<{ enabled: boolean; count: number; maxItems: number }>({ enabled: false, count: 0, maxItems: 30 });
  const [clipEntries, setClipEntries] = useState<Array<{ id: string; text: string; redacted?: boolean; pinned: boolean; updatedAt: number }>>([]);
  const [activeTimers, setActiveTimers] = useState(() => agentEngine.getActiveTimers());
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [dueReminders, setDueReminders] = useState<Array<{ id: string; text: string; repeat: string; late?: boolean }>>([]);
  const [isHiddenDoc, setIsHiddenDoc] = useState<boolean>(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );

  const overlayRootRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimerRef = useRef<any>(null);
  const followUpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const continuousActiveRef = useRef<boolean>(false);
  const talkHeldRef = useRef(false);
  const manualFinishRef = useRef(false);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = isInputOpen;
  const silenceStreakRef = useRef<number>(0);
  const requestIdRef = useRef(0);
  const mutedRequestRef = useRef<number | null>(null);

  // Native hit-test click-through & pointer drag refs
  const lastRectsSigRef = useRef<string>('');
  const draggingRef = useRef<boolean>(false);
  const pendingApprovalRef = useRef<boolean>(false);
  const suppressNextClickRef = useRef<boolean>(false);
  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);

  const shortcutActionsRef = useRef({
    toggle: () => {},
    dismiss: () => {},
    wake: (_draft?: string) => {},
    routine: (_name: string) => {}, talkHold: (_down: boolean) => {}
  });

  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const changed = () => setSystemDark(media.matches);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  const isDark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark);

  const refreshSuggestions = useCallback(() => {
    if (settings.overlay.showHistorySuggestions === false) {
      setHistorySuggestions([]);
      return;
    }
    setHistorySuggestions(deriveHistorySuggestions(dbService.getMessages(), 3));
  }, [settings.overlay.showHistorySuggestions]);

  useEffect(() => {
    const syncTimers = () => {
      setActiveTimers(agentEngine.getActiveTimers());
      setTimerNow(Date.now());
    };
    syncTimers();
    const unsubTimers = agentEngine.subscribeTimers(syncTimers);
    const unsubReminder = desktopBridge.onReminderDue(reminder => {
      setDueReminders(prev => prev.some(r => r.id === reminder.id && r.text === reminder.text) ? prev : [...prev, reminder]);
      if (!isChat) setIsInputOpen(true);
    });
    return () => {
      unsubTimers();
      unsubReminder();
    };
  }, [isChat]);

  useEffect(() => {
    if (activeTimers.length === 0) return;
    const tick = window.setInterval(() => setTimerNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [activeTimers.length]);

  const refreshClipboardDrawer = useCallback(async () => {
    const [st, items] = await Promise.all([
      desktopBridge.getClipboardHistoryStatus(),
      desktopBridge.listClipboardHistory()
    ]);
    setClipStatus(st);
    setClipEntries(items);
  }, []);

  const handleSnipRegion = useCallback(async () => {
    if (!isNativeDesktop()) {
      setBubbleText('Region snip is available in the Windows desktop app.');
      return;
    }
    setIsCapturingScreen(true);
    setBubbleText('Select a region on screen…');
    try {
      const res = await desktopBridge.pickScreenRegion();
      if (res.success && res.context) {
        setScreenContextSummary({
          processName: res.context.processName,
          windowTitle: res.context.windowTitle,
          stale: false,
          sourceLabel: res.context.sourceLabel
        });
        setBubbleText(`Region captured (${res.context.ocrText ? res.context.ocrText.length + ' chars read' : 'ready'}). Ask about it or say "copy text from screen".`);
      } else if (!res.cancelled) {
        setBubbleText(res.error || 'Region capture failed.');
      } else {
        setBubbleText('Region capture cancelled.');
      }
    } finally {
      setIsCapturingScreen(false);
    }
  }, []);

  useEffect(() => {
    if (!isInputOpen && !isChat) return;
    let alive = true;
    void Promise.all([
      desktopBridge.listWorkspaces().catch(() => []),
      desktopBridge.listSchedule().catch(() => ({ reminders: [], routines: [] })),
      desktopBridge.listInstalledAppNames().catch(() => [])
    ]).then(([ws, sched, appNames]) => {
      if (!alive) return;
      setAutocompleteItems({
        workspaces: ws.map(w => w.name),
        routines: sched.routines.map(r => r.name),
        apps: appNames
      });
    });
    return () => { alive = false; };
  }, [isInputOpen, isChat]);

  useEffect(() => {
    const unsubSnip = desktopBridge.onTriggerSnipRegion(() => {
      setIsInputOpen(true);
      void handleSnipRegion();
    });
    return () => unsubSnip();
  }, [handleSnipRegion]);

  useEffect(() => {
    refreshSuggestions();
  }, [refreshSuggestions, isInputOpen]);

  const reportInteractiveRects = useCallback(() => {
    if (isChat || !isNativeDesktop()) return;
    let rects: Array<{ x: number; y: number; width: number; height: number }> = [];
    if (pendingApprovalRef.current || draggingRef.current) {
      rects = [{
        x: 0,
        y: 0,
        width: Math.max(1, window.innerWidth),
        height: Math.max(1, window.innerHeight)
      }];
    } else if (overlayRootRef.current) {
      const nodes = overlayRootRef.current.querySelectorAll<HTMLElement>('[data-companio-interactive="true"]');
      rects = Array.from(nodes)
        .map((node) => {
          const r = node.getBoundingClientRect();
          return {
            x: Math.floor(r.left),
            y: Math.floor(r.top),
            width: Math.ceil(r.width),
            height: Math.ceil(r.height)
          };
        })
        .filter((r) => r.width > 0 && r.height > 0);
    }
    const sig = JSON.stringify(rects);
    if (sig !== lastRectsSigRef.current) {
      lastRectsSigRef.current = sig;
      void desktopBridge.setOverlayInteractiveRects(rects);
    }
  }, []);

  useEffect(() => {
    pendingApprovalRef.current = Boolean(pendingApproval);
    const raf = requestAnimationFrame(() => reportInteractiveRects());
    return () => cancelAnimationFrame(raf);
  }, [
    isInputOpen,
    bubbleText,
    activePlan,
    pendingApproval,
    isSleeping,
    isClosing,
    characterState,
    settings.overlay.scale,
    characterMode,
    isProcessing,
    incomingDraft,
    isDragging,
    historySuggestions,
    reportInteractiveRects
  ]);

  useEffect(() => {
    if (!isNativeDesktop() || !overlayRootRef.current) return;
    const root = overlayRootRef.current;
    let rafId = 0;
    const schedule = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => reportInteractiveRects());
    };
    schedule();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    const observe = () => {
      if (!ro) return;
      ro.disconnect();
      ro.observe(root);
      root.querySelectorAll('[data-companio-interactive="true"]').forEach(node => ro.observe(node));
    };
    observe();
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => { observe(); schedule(); }) : null;
    if (mo) mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-companio-interactive'] });
    window.addEventListener('resize', schedule);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [reportInteractiveRects]);

  const resolveApproval = (approved: boolean) => {
    const resolver = approvalResolverRef.current;
    approvalResolverRef.current = null;
    setPendingApproval(null);
    resolver?.(approved);
  };

  const requestApproval = (plan: TaskPlan): Promise<boolean> => {
    if (approvalResolverRef.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      approvalResolverRef.current = resolve;
      setPendingApproval(plan);
    });
  };

  const cancelPendingHide = () => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setIsClosing(false);
  };

  // Closing the chat leaves the companion on screen. Only an explicit "hide"
  // request removes the whole window.
  const handleDismiss = (hideWindow = false) => {
    if (approvalResolverRef.current) {
      resolveApproval(false);
      return;
    }
    requestIdRef.current++;
    setIsProcessing(false);
    setIsFinishingVoice(false);
    agentEngine.cancelActiveTask();
    void desktopBridge.cancelManagedAiChat();
    clearTimeout(resetTimerRef.current);
    if (followUpTimerRef.current) { clearTimeout(followUpTimerRef.current); followUpTimerRef.current = null; }
    continuousActiveRef.current = false;
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    speechService.stopListening();
    speechService.stopSpeaking();
    void desktopBridge.cancelScreenCapture?.().catch(() => {});
    void desktopBridge.clearScreenContext?.().catch(() => {});
    setIsCapturingScreen(false);
    setScreenContextSummary(null);
    setIsListeningVoice(false);
    // A window that is about to hide keeps its panel until it is gone.
    if (!isChat && (!hideWindow || !isNativeDesktop())) setIsInputOpen(false);
    setIncomingDraft(null);
    setActivePlan(null);
    setVoiceTranscript(null);
    setVoiceAlternatives([]);
    setCharacterState(isSleeping ? 'sleeping' : 'idle');
    setReactionId('idle');
    setBubbleText('');
    setAudioLevel(0);
    if (!isChat && isNativeDesktop()) void desktopBridge.setIgnoreMouseEvents(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (isChat || !hideWindow || !isNativeDesktop()) return;
    setIsClosing(true);
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      void desktopBridge.hideOverlay().then(() => { setIsInputOpen(false); setIsClosing(false); });
    }, 170);
  };

  useLayoutEffect(() => {
    // The global shortcut belongs to the desktop assistant window.
    if (isChat) return;
    const unbindToggle = desktopBridge.onShortcutToggle(() => shortcutActionsRef.current.toggle());
    const unbindDismiss = desktopBridge.onShortcutDismiss?.(() => shortcutActionsRef.current.dismiss());
    const unbindRoutine = desktopBridge.onRoutineDue(name => shortcutActionsRef.current.routine(name));
    const unbindTalk = desktopBridge.onTalkHold(down => shortcutActionsRef.current.talkHold(down));
    const unbindWake = isNativeDesktop()
      ? desktopBridge.onShortcut(draft => shortcutActionsRef.current.wake(draft))
      : () => {};
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') shortcutActionsRef.current.dismiss();
    };
    const handleVisibilityChange = () => {
      setIsHiddenDoc(document.visibilityState === 'hidden');
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      unbindToggle();
      unbindWake();
      if (unbindDismiss) unbindDismiss();
      unbindRoutine();
      unbindTalk();
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearTimeout(resetTimerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (followUpTimerRef.current) clearTimeout(followUpTimerRef.current);
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
        if (approvalResolverRef.current) {
        approvalResolverRef.current(false);
        approvalResolverRef.current = null;
      }
      speechService.stopListening();
      speechService.stopSpeaking();
    };
  }, []);

  const handleWakeAndActivate = (draft?: string) => {
    cancelPendingHide();
    const wasSleeping = isSleeping;
    if (wasSleeping) {
      setIsSleeping(false);
      void desktopBridge.setOverlaySleeping(false);
    }
    setIsInputOpen(true);
    refreshSuggestions();
    if (typeof draft === 'string' && draft.trim()) {
      // Draft handoff is a prefill only, including during a pending review.
      setIncomingDraft({ text: draft });
    }
    if (pendingApprovalRef.current || isProcessing || isListeningVoice || speechService.isSpeaking()) return;
    if (isInputOpen) overlayRootRef.current?.querySelector<HTMLElement>('[aria-label="Companio command"]')?.focus();
    clearTimeout(resetTimerRef.current);
    if (!isInputOpen) {
      setActivePlan(null);
      setBubbleText('');
      setCharacterState(wasSleeping ? 'waking' : 'idle');
      if (wasSleeping) {
        if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
        reactionTimerRef.current = setTimeout(() => {
          setCharacterState(previous => previous === 'waking' ? 'idle' : previous);
        }, 520);
      }
    }
    if (typeof draft === 'string') return; // Dashboard opens never auto-start the microphone.
    if (settings.overlay.soundEffects && !settings.voice.wakePhraseEnabled) speechService.playChime('activate');
    if (settings.voice.wakePhraseEnabled && !isListeningVoice) handleVoiceToggle(true);
  };

  useEffect(() => {
    if (isChat || isNativeDesktop()) return;
    const draft = sessionStorage.getItem('companio-preview-draft');
    if (draft !== null) {
      sessionStorage.removeItem('companio-preview-draft');
      shortcutActionsRef.current.wake(draft);
    }
  }, []);

  const handleCharacterTouch = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (isSleeping || !isInputOpen) handleWakeAndActivate();
    else overlayRootRef.current?.querySelector<HTMLElement>('[aria-label="Companio command"]')?.focus();
  };

  // Native pointer-driven overlay drag (works on character silhouette or move handle without DPI drift)
  const beginDragPointer = (e: React.PointerEvent<HTMLElement>, immediate = false) => {
    if (e.button !== 0 || pendingApprovalRef.current) return;
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startX: e.screenX,
      startY: e.screenY,
      started: false
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    if (immediate) {
      dragSessionRef.current.started = true;
      draggingRef.current = true;
      setIsDragging(true);
      reportInteractiveRects();
      void desktopBridge.startOverlayDrag();
    }
  };

  const moveDragPointer = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    if (!session.started) {
      const dist = Math.hypot(e.screenX - session.startX, e.screenY - session.startY);
      if (dist < 5) return;
      session.started = true;
      suppressNextClickRef.current = true;
      draggingRef.current = true;
      setIsDragging(true);
      reportInteractiveRects();
      void desktopBridge.startOverlayDrag();
    } else {
      void desktopBridge.moveOverlayDrag();
    }
  };

  const endDragPointer = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    dragSessionRef.current = null;
    if (session.started) {
      draggingRef.current = false;
      setIsDragging(false);
      void desktopBridge.endOverlayDrag().finally(() => {
        reportInteractiveRects();
      });
    }
  };

  const handleMoveKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const map: Record<string, 'left' | 'right' | 'up' | 'down'> = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down'
    };
    const dir = map[e.key];
    if (!dir) return;
    e.preventDefault();
    void desktopBridge.moveCompanion(dir);
  };

  const scheduleContinuousFollowUp = () => {
    if (followUpTimerRef.current) {
      clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    if (!continuousActiveRef.current || settings.voice.continuousConversation !== true) return;
    if (isSleeping || pendingApprovalRef.current) {
      continuousActiveRef.current = false;
      return;
    }
    followUpTimerRef.current = setTimeout(() => {
      followUpTimerRef.current = null;
      if (continuousActiveRef.current && !isSleeping && !pendingApprovalRef.current && !speechService.isSpeaking()) {
        startVoiceSession(false);
      }
    }, 320);
  };

  const handleStopVoice = () => {
    if (followUpTimerRef.current) {
      clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    continuousActiveRef.current = false;
    silenceStreakRef.current = 0;
    requestIdRef.current++;
    setIsProcessing(false);
    setIsFinishingVoice(false);
    agentEngine.cancelActiveTask();
    void desktopBridge.cancelManagedAiChat();
    speechService.stopListening();
    speechService.stopSpeaking();
    void desktopBridge.cancelScreenCapture?.().catch(() => {});
    void desktopBridge.clearScreenContext?.().catch(() => {});
    setIsCapturingScreen(false);
    setScreenContextSummary(null);
    setIsListeningVoice(false);
    setAudioLevel(0);
    setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
    setActivePlan(null);
    setBubbleText('Voice stopped.');
  };

  /** Runs clearly safe speech; anything else is shown for review first. */
  const handleVoiceResult = (
    final: string,
    details: { language?: string; confidence?: number; alternatives?: string[]; warning?: string } | undefined,
    autoSendEnabled: boolean
  ) => {
    const confirmedBasic = canonicalBasicVoiceCommand(
      final, details?.confidence, autoSendEnabled,
      details?.alternatives || []
    );
    if (confirmedBasic || (
      !details?.alternatives?.length &&
      shouldAutoSubmitVoice(final, details?.confidence, autoSendEnabled)
    )) {
      setVoiceTranscript(null);
      void handleExecuteQuery(confirmedBasic || final, { fromVoice: true });
      return;
    }
    continuousActiveRef.current = false;
    setVoiceTranscript(final);
    setVoiceAlternatives(details?.alternatives?.slice(0, 3) || []);
    setIsInputOpen(true);
    const source = details?.language ? ' (' + details.language + ')' : '';
    const warningNote = details?.warning ? ' ' + details.warning : '';
    const uncertain = typeof details?.confidence === 'number' && details.confidence < 0.65
      ? ' Low recognition confidence; please correct any mistakes.'
      : '';
    setBubbleText('Heard' + source + ': "' + final + '". Review or choose another match below, then Send.' + warningNote + uncertain);
  };

  const startVoiceSession = (allowFromSleeping = false, held = false) => {
    if (isSleeping && !allowFromSleeping) {
      setBubbleText('Wake me first to use the microphone.');
      return;
    }
    if (followUpTimerRef.current) {
      clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    if (isListeningVoice) {
      continuousActiveRef.current = false;
      speechService.stopListening();
      setIsListeningVoice(false);
      setCharacterState('idle');
      setAudioLevel(0);
      setBubbleText('Listening paused.');
      return;
    }
    manualFinishRef.current = false;
    setIsFinishingVoice(false);
    setVoiceTranscript(null);
    setVoiceAlternatives([]);
    if (isProcessing || speechService.isSpeaking() || characterState === 'thinking' || characterState === 'talking') {
      // Barge-in invalidates the old request so late tokens cannot overwrite the mic UI.
      requestIdRef.current++;
      setIsProcessing(false);
      agentEngine.cancelActiveTask();
      continuousActiveRef.current = false;
      void desktopBridge.cancelManagedAiChat().catch(() => {});
      speechService.stopSpeaking();
      setActivePlan(null);
    }
    if (settings.voice.continuousConversation === true && !held) {
      continuousActiveRef.current = true;
    }
    setIsListeningVoice(true);
    setCharacterState('listening');
    setIsInputOpen(true);
    setBubbleText(
      held
        ? 'Listening… let go to send.'
        : settings.voice.continuousConversation
        ? 'Listening (hands-free live mode)… Speak naturally.'
        : 'Listening to your voice… Speak now!'
    );
    const engineChoice = settings.voice.recognitionEngine === 'whisper'
      ? 'whisper'
      : settings.voice.recognitionEngine === 'windows'
        ? 'windows'
        : 'auto';
    speechService.startListening(
      (interim) => {
        setBubbleText(interim);
      },
      (final, details) => {
        silenceStreakRef.current = 0;
        setIsListeningVoice(false);
        setAudioLevel(0);
        setCharacterState('idle');
        handleVoiceResult(final, details, !manualFinishRef.current && (settings.voice.autoSendSafeSpeech === true || settings.voice.continuousConversation === true));
      },
      (err) => {
        continuousActiveRef.current = false;
        setIsListeningVoice(false);
        setAudioLevel(0);
        setCharacterState('idle');
        setIsInputOpen(true);
        setBubbleText(err);
      },
      (lvl) => {
        setAudioLevel(lvl);
      },
      () => {
        setIsListeningVoice(false);
        setAudioLevel(0);
        setCharacterState('idle');
        if (continuousActiveRef.current && silenceStreakRef.current < 1) {
          silenceStreakRef.current++;
          setBubbleText('Still listening… speak or click Stop.');
          scheduleContinuousFollowUp();
          return;
        }
        continuousActiveRef.current = false;
        silenceStreakRef.current = 0;
        setBubbleText('No speech recognized. Tap Mic to speak again or check Voice Settings.');
      },
      settings.voice.recognitionLanguage || 'en-IN',
      settings.overlay.soundEffects,
      engineChoice,
      {
        pauseToleranceMs: settings.voice.naturalPauseToleranceMs ?? 1400,
        deviceId: settings.voice.microphoneDeviceId,
        cloudTranscription: settings.voice.cloudTranscription === true,
        manualStop: held
      }
    );
  };

  const voiceResultRef = useRef(handleVoiceResult);
  const startSessionRef = useRef(startVoiceSession);
  voiceResultRef.current = handleVoiceResult;
  startSessionRef.current = startVoiceSession;

  const wakeReady = !isChat && isNativeDesktop() && settings.voice.heyCompanio === true &&
    !isListeningVoice && !isProcessing && !isSleeping && !pendingApproval &&
    characterState !== 'talking' && characterState !== 'thinking';

  useEffect(() => {
    if (!wakeReady) return;
    return startWakeListener({
      createRecorder: () => {
        const recorder = new LocalWhisperRecorder();
        return {
          capture: () => recorder.capture(undefined, {
            initialTimeoutMs: 12000, pauseToleranceMs: 900, maxDurationMs: 12000,
            deviceId: settings.voice.microphoneDeviceId
          }),
          cancel: () => recorder.cancel()
        };
      },
      transcribe: (wav) => desktopBridge.transcribeWithWhisper(wav),
      cancelTranscribe: () => { void desktopBridge.cancelWhisper(); },
      isSpeaking: () => speechService.isSpeaking(),
      onWake: (command) => {
        setIsInputOpen(true);
        if (command) voiceResultRef.current(command, undefined, true);
        else startSessionRef.current(false);
      },
      onError: (message) => setBubbleText('"Hey Companio" stopped listening. ' + message)
    });
  }, [wakeReady, settings.voice.microphoneDeviceId]);

  const handleCaptureScreen = async () => {
    if (settings.screenAwareness?.enabled !== true) {
      setBubbleText('Screen awareness is turned off. Enable it in Settings → Screen Awareness to inspect your active window locally.');
      return;
    }
    setIsCapturingScreen(true);
    setBubbleText('Inspecting active window locally (OCR & UI Automation)…');
    try {
      const res = await desktopBridge.captureScreenContext({ mode: 'active_window' });
      if (res.cancelled) {
        setBubbleText('Screen capture cancelled.');
      } else if (res.success && res.context) {
        setScreenContextSummary({
          processName: res.context.processName,
          windowTitle: res.context.windowTitle,
          stale: false,
          sourceLabel: res.context.sourceLabel
        });
        setBubbleText(`Ready (${res.context.processName}). Ask anything about "${res.context.windowTitle.slice(0, 48)}".`);
      } else {
        setBubbleText(res.error || 'Could not inspect active window.');
      }
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const handleCancelScreenCapture = () => {
    void desktopBridge.cancelScreenCapture?.();
    setIsCapturingScreen(false);
    setBubbleText('Screen capture cancelled.');
  };

  const handleClearScreenContext = () => {
    void desktopBridge.clearScreenContext?.();
    setScreenContextSummary(null);
    setBubbleText('Screen context cleared.');
  };

  // Get the on-device model ready before the first request is typed.
  useEffect(() => {
    const local = settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local';
    if (isInputOpen && local && settings.ai.preloadModel !== false) void desktopBridge.warmManagedAi?.(REWRITE_PROMPT);
  }, [isInputOpen, settings.ai.provider, settings.ai.preloadModel]);

  const handleVoiceToggle = (allowFromSleeping = false) => {
    startVoiceSession(allowFromSleeping);
  };

  /** The activation shortcut is being held: listen until it is let go. */
  const handleTalkHold = (down: boolean) => {
    if (down) {
      if (approvalResolverRef.current) return;
      talkHeldRef.current = true;
      // A recording already under way simply ends when the key is let go.
      if (isListeningVoice) return;
      if (!isInputOpen || isClosing) handleWakeAndActivate('');
      startVoiceSession(true, true);
      return;
    }
    if (!talkHeldRef.current) return;
    talkHeldRef.current = false;
    continuousActiveRef.current = false;
    // The microphone can still be opening after a very short hold.
    const finish = (tries: number) => {
      if (talkHeldRef.current) return;
      void speechService.finishListening().then(accepted => {
        if (accepted !== false) {
          if (accepted) setBubbleText('Finishing speech recognition…');
          return;
        }
        if (tries < 12) { setTimeout(() => finish(tries + 1), 150); return; }
        speechService.stopListening();
        setIsListeningVoice(false);
        setCharacterState('idle');
        setBubbleText('Hold the keys a little longer while you speak.');
      });
    };
    finish(0);
  };

  const handleExecuteQuery = async (query: string, execOptions: { fromVoice?: boolean; retry?: TaskPlan } = {}) => {
    if (approvalResolverRef.current) return;
    const requestId = ++requestIdRef.current;
    setIsProcessing(false);
    setIncomingDraft(null);
    void desktopBridge.cancelManagedAiChat().catch(() => {});
    if (followUpTimerRef.current) {
      clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    agentEngine.cancelActiveTask();
    if (approvalResolverRef.current) resolveApproval(false);
    speechService.stopSpeaking();
    setVoiceTranscript(null);
    setVoiceAlternatives([]);
    clearTimeout(resetTimerRef.current);
    const companion = parseCompanionCommand(query);
    if (companion) {
      if (companion.kind === 'hide') { handleDismiss(true); return; }
      if (companion.kind === 'sleep') { handleToggleSleep(); return; }
      if (companion.kind === 'chat') { setIsInputOpen(true); setBubbleText(''); return; }
      if (companion.kind === 'wake' || companion.kind === 'open') { handleWakeAndActivate(); return; }
      if (companion.kind === 'move') {
        const result = await desktopBridge.moveCompanion(companion.direction);
        if (requestId !== requestIdRef.current) return;
        setActivePlan(null);
        setCharacterState(result.success ? 'idle' : 'confused');
        setBubbleText(result.success ? (result.message || 'Moved Companio.') : (result.error || 'Could not move the companion.'));
      }
      return;
    }
    setIsProcessing(true);
    const streamReqId = 'overlay_' + requestId + '_' + Date.now();
    const speechBuffer = createSentenceSpeechBuffer();
    let responseFinalized = false;
    const keepVoiceLoop = execOptions.fromVoice === true && settings.voice.continuousConversation === true;
    setTurnStartedAt(Date.now());
    setActivePlan(null);
    setCharacterState('thinking');
    setBubbleText('Working on your request…');
    setIsInputOpen(true);

    dbService.addMessage({
      id: 'msg_' + crypto.randomUUID(),
      sender: 'user',
      content: query,
      timestamp: Date.now()
    });
    refreshSuggestions();

    const makeTtsCallbacks = (autoClearBubbleMs?: number, allowFollowUp = false) => ({
      voiceName: settings.voice.ttsVoice,
      rate: settings.voice.ttsRate,
      pitch: settings.voice.ttsPitch,
      volume: settings.voice.ttsVolume,
      characterId: characterMode ? settings.characterId : undefined,
      onStart: () => { if (requestId === requestIdRef.current) setCharacterState(previous => previous === 'sleeping' ? previous : 'talking'); },
      onEnd: () => {
        if (requestId !== requestIdRef.current || !responseFinalized) return;
        setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
        if (allowFollowUp && !speechService.isSpeaking()) {
          scheduleContinuousFollowUp();
        }
        if (typeof autoClearBubbleMs === 'number' && autoClearBubbleMs > 0 && !continuousActiveRef.current) {
          clearTimeout(resetTimerRef.current);
          resetTimerRef.current = setTimeout(() => {
            setReactionId('idle');
            if (!chatOpenRef.current) setBubbleText('');
          }, autoClearBubbleMs);
        }
      },
      onAudioLevel: (lvl: number) => { if (requestId === requestIdRef.current) setAudioLevel(lvl); }
    });

    const unbindStream = typeof desktopBridge.onManagedAiToken === 'function'
      ? desktopBridge.onManagedAiToken((chunk) => {
          if (requestId !== requestIdRef.current) return;
          if (chunk?.requestId === streamReqId && chunk.full) {
            if (!chunk.full.trimStart().startsWith('{')) {
              setBubbleText(chunk.full);
              if (!settings.voice.muted && mutedRequestRef.current !== requestId) {
                setCharacterState((prev) => prev === 'sleeping' ? prev : 'talking');
                const readySentences = speechBuffer.pushFull(chunk.full);
                for (const sentence of readySentences) {
                  speechService.enqueueSpeak(sentence, makeTtsCallbacks(8000, keepVoiceLoop));
                }
              }
            }
          }
        })
      : () => {};

    try {
      const plan = execOptions.retry ?? await agentEngine.planTask(query, settings.ai, {
        requestId: streamReqId,
        stream: true,
        attachScreenContext: Boolean(screenContextSummary)
      });
      if (requestId !== requestIdRef.current) return;
      setActivePlan(plan);
      if (plan.reactionId) setReactionId(plan.reactionId);

      if (plan.steps.length === 0) {
        const reply = plan.finalMessage || 'No answer was returned.';
        // If streamed inference failed or was cancelled, discard its partial
        // speech buffer rather than splicing the fallback onto a stale reply.
        if (plan.status !== 'completed' || plan.recoveryHint) {
          continuousActiveRef.current = false;
          speechService.stopSpeaking();
          speechBuffer.reset();
        }
        responseFinalized = true;
        setBubbleText(reply);
        if (plan.clarificationNeeded) {
          setReactionId('confused');
        }
        const canSpeak = !settings.voice.muted && mutedRequestRef.current !== requestId && typeof window !== 'undefined' && 'speechSynthesis' in window;
        if (canSpeak) {
          if (speechBuffer.hasSpokenAny()) {
            const tail = speechBuffer.flushRemaining(reply);
            if (tail.length > 0) {
              for (const sentence of tail) {
                speechService.enqueueSpeak(sentence, makeTtsCallbacks(8000, keepVoiceLoop));
              }
            } else if (!speechService.isSpeaking()) {
              setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
              if (keepVoiceLoop) scheduleContinuousFollowUp();
            }
          } else {
            setCharacterState('talking');
            speakReply(reply, 8000);
          }
        } else {
          if (plan.clarificationNeeded) {
            setCharacterState('confused');
          } else {
            setCharacterState('idle');
          }
          if (keepVoiceLoop) {
            followUpTimerRef.current = setTimeout(() => {
              followUpTimerRef.current = null;
              scheduleContinuousFollowUp();
            }, 900);
          } else {
            resetTimerRef.current = setTimeout(() => {
              setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
              setReactionId('idle');
              if (!chatOpenRef.current) setBubbleText('');
            }, 10000);
          }
        }
        dbService.addMessage({
          id: 'msg_' + crypto.randomUUID(),
          sender: 'companio',
          content: reply,
          timestamp: Date.now(),
          status: plan.status === 'completed' && !plan.recoveryHint ? 'info' : 'error'
        });
        return;
      }

      if (requiresActionReview(plan)) {
        const approved = await requestApproval(plan);
        if (requestId !== requestIdRef.current) return;
        if (!approved) {
          plan.status = 'cancelled';
          plan.steps.forEach((step) => { step.status = 'cancelled'; });
          setActivePlan({ ...plan });
          setCharacterState('idle');
          setReactionId('idle');
          setBubbleText('Action plan cancelled. Nothing was executed.');
          dbService.addMessage({
            id: 'msg_' + crypto.randomUUID(),
            sender: 'companio',
            content: 'Action plan cancelled by user; no actions executed.',
            timestamp: Date.now(),
            taskPlan: plan,
            status: 'info'
          });
          return;
        }
      }

      const finalPlan = await agentEngine.executePlan(plan, (updated) => {
        if (requestId !== requestIdRef.current) return;
        setActivePlan({ ...updated });
        if (updated.status === 'executing') {
          setCharacterState('executing');
          const currentStep = updated.steps[updated.currentStepIndex];
          setBubbleText(currentStep ? currentStep.description : 'Executing...');
        }
      });

      if (finalPlan.status === 'cancelled') {
        dbService.addMessage({
          id: 'msg_' + crypto.randomUUID(),
          sender: 'companio',
          content: finalPlan.error || 'Task stopped.',
          timestamp: Date.now(),
          taskPlan: finalPlan,
          status: 'info'
        });
      }
      if (requestId !== requestIdRef.current) return;
      if (finalPlan.status === 'completed') {
        const sleepStep = finalPlan.steps.find(step => step.result?.companionState === 'sleeping');
        const wakeStep = finalPlan.steps.find(step => step.result?.companionState === 'idle');
        if (sleepStep) {
          setIncomingDraft(null);
    setIsSleeping(true);
          void desktopBridge.setOverlaySleeping(true);
          setCharacterState('sleeping');
          setReactionId('idle');
        } else if (wakeStep) {
          setIsSleeping(false);
          void desktopBridge.setOverlaySleeping(false);
          setCharacterState('waking');
          setReactionId('happy');
        } else {
          const browserHandoffOnly = finalPlan.steps.length > 0 &&
            finalPlan.steps.every(step => step.result?.handoffOnly === true);
          setCharacterState(browserHandoffOnly ? 'idle' : 'success');
          setReactionId(finalPlan.reactionId || (browserHandoffOnly ? 'happy' : 'proud'));
          if (!browserHandoffOnly && settings.overlay.soundEffects) {
            speechService.playChime('success');
          }
        }

        const successMsg = friendlyReply(finalPlan) || finalPlan.finalMessage || 'All done! ✨';
        setBubbleText(successMsg);
        speakReply(spokenText(successMsg));

        dbService.addMessage({
          id: 'msg_' + crypto.randomUUID(),
          sender: 'companio',
          content: successMsg,
          timestamp: Date.now(),
          taskPlan: finalPlan,
          status: 'success'
        });
        refreshSuggestions();

        resetTimerRef.current = setTimeout(() => {
          setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
          setReactionId('idle');
          if (!chatOpenRef.current) { setActivePlan(null); setBubbleText(''); }
        }, 8000);
      } else if (finalPlan.status === 'cancelled') {
        setCharacterState('confused');
        setReactionId('confused');
        setBubbleText('Task cancelled.');
        speakReply('Task cancelled.');
        resetTimerRef.current = setTimeout(() => {
          setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
          setReactionId('idle');
          if (!chatOpenRef.current) { setActivePlan(null); setBubbleText(''); }
        }, 4000);
      } else {
        setCharacterState('failure');
        setReactionId('concerned');
        if (settings.overlay.soundEffects) speechService.playChime('error');
        const errorMsg = friendlyReply(finalPlan) || finalPlan.error || 'Oops, something went wrong.';
        setBubbleText(errorMsg);
        speakReply(spokenText(errorMsg));

        dbService.addMessage({
          id: 'msg_' + crypto.randomUUID(),
          sender: 'companio',
          content: errorMsg,
          timestamp: Date.now(),
          taskPlan: finalPlan,
          status: 'error'
        });

        resetTimerRef.current = setTimeout(() => {
          setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
          setReactionId('idle');
          if (!chatOpenRef.current) { setActivePlan(null); setBubbleText(''); }
        }, 10000);
      }
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return;
      continuousActiveRef.current = false;
      speechService.stopSpeaking();
      const message = err instanceof Error ? err.message : 'Could not process this request.';
      const text = message.length <= 220 ? 'Oops! ' + message : 'Oops, something went wrong. Please try again.';
      setCharacterState('failure');
      setReactionId('concerned');
      setBubbleText(text);
      speakReply(text);
      dbService.addMessage({
        id: 'msg_' + crypto.randomUUID(),
        sender: 'companio',
        content: text,
        timestamp: Date.now(),
        status: 'error'
      });
      resetTimerRef.current = setTimeout(() => {
        setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
        setReactionId('idle');
        if (!chatOpenRef.current) { setActivePlan(null); setBubbleText(''); }
      }, 10000);
    } finally {
      unbindStream();
      if (requestId === requestIdRef.current) setIsProcessing(false);
    }
  };

  const speakReply = (text: string, autoClearBubbleMs?: number) => {
    const requestId = requestIdRef.current;
    if (settings.voice.muted || mutedRequestRef.current === requestId) return;
    speechService.speak(text, {
      voiceName: settings.voice.ttsVoice,
      rate: settings.voice.ttsRate,
      pitch: settings.voice.ttsPitch,
      volume: settings.voice.ttsVolume,
      characterId: characterMode ? settings.characterId : undefined,
      onStart: () => { if (requestId === requestIdRef.current) setCharacterState(previous => previous === 'sleeping' ? previous : 'talking'); },
      onEnd: () => {
        if (requestId !== requestIdRef.current) return;
        setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
        if (continuousActiveRef.current) {
          scheduleContinuousFollowUp();
        }
        if (typeof autoClearBubbleMs === 'number' && autoClearBubbleMs > 0 && !continuousActiveRef.current) {
          clearTimeout(resetTimerRef.current);
          resetTimerRef.current = setTimeout(() => {
            setReactionId('idle');
            if (!chatOpenRef.current) setBubbleText('');
          }, autoClearBubbleMs);
        }
      },
      onAudioLevel: (lvl) => { if (requestId === requestIdRef.current) setAudioLevel(lvl); }
    });
  };

  const handleCancelTask = () => {
    if (approvalResolverRef.current) {
      resolveApproval(false);
      return;
    }
    requestIdRef.current++;
    setIsProcessing(false);
    setIsFinishingVoice(false);
    continuousActiveRef.current = false;
    if (followUpTimerRef.current) { clearTimeout(followUpTimerRef.current); followUpTimerRef.current = null; }
    clearTimeout(resetTimerRef.current);
    agentEngine.cancelActiveTask();
    void desktopBridge.cancelManagedAiChat();
    speechService.stopSpeaking();
    setActivePlan(previous => previous
      ? {
          ...previous,
          status: 'cancelled',
          steps: previous.steps.map(step =>
            step.status === 'pending' || step.status === 'running' ? { ...step, status: 'cancelled' } : step
          )
        }
      : null
    );
    setCharacterState('idle');
    setReactionId('idle');
    setBubbleText('Stopped. Remaining steps will not run; an already-started Windows action may still finish.');
  };

  const handleToggleSleep = () => {
    clearTimeout(resetTimerRef.current);
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    if (isSleeping) {
      handleWakeAndActivate();
      return;
    }
    if (followUpTimerRef.current) {
      clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    continuousActiveRef.current = false;
    speechService.stopListening();
    speechService.stopSpeaking();
    void desktopBridge.cancelScreenCapture?.().catch(() => {});
    void desktopBridge.clearScreenContext?.().catch(() => {});
    setIsCapturingScreen(false);
    setScreenContextSummary(null);
    requestIdRef.current++;
    setIsProcessing(false);
    setIsFinishingVoice(false);
    agentEngine.cancelActiveTask();
    void desktopBridge.cancelManagedAiChat();
    if (approvalResolverRef.current) resolveApproval(false);
    setIsListeningVoice(false);
    setAudioLevel(0);
    setActivePlan(null);
    setVoiceTranscript(null);
    setVoiceAlternatives([]);
    setIsInputOpen(false);
    setIncomingDraft(null);
    setIsSleeping(true);
    void desktopBridge.setOverlaySleeping(true);
    setCharacterState('sleeping');
    setReactionId('idle');
    setBubbleText('');
  };

  shortcutActionsRef.current = {
    toggle: () => {
      if (approvalResolverRef.current || (isInputOpen && !isClosing)) handleDismiss(true);
      else handleWakeAndActivate();
    },
    dismiss: () => handleDismiss(),
    wake: handleWakeAndActivate,
    routine: (name: string) => { void handleExecuteQuery('run ' + name + ' routine'); },
    talkHold: handleTalkHold
  };

  const overlayScale = isInputOpen ? Math.min(settings.overlay.scale, 0.42) : Math.min(settings.overlay.scale, 1.25);
  const moveHandle = (
    <button type="button" tabIndex={0} className={'overlay-icon-button overlay-grip ' + (isDragging ? 'cursor-grabbing' : 'cursor-grab')}
      aria-label="Drag to move Companio around your desktop" title="Drag or use arrow keys to reposition Companio"
      onPointerDown={e => beginDragPointer(e, true)} onPointerMove={moveDragPointer} onPointerUp={endDragPointer}
      onPointerCancel={endDragPointer} onKeyDown={handleMoveKeyDown}>
      <GripHorizontal className="h-4 w-4" />
    </button>
  );

  const reply = (
    <SpeechBubble text={bubbleText} state={characterState} activePlan={activePlan}
              onCancel={handleCancelTask} isProcessing={isProcessing}
              onRetry={isProcessing || activePlan?.status !== 'failed' ? undefined
                : activePlan.retryable && activePlan.steps.length === 1
                  ? () => { void handleExecuteQuery(activePlan.query); }
                  : remainingSteps(activePlan).length
                    ? () => { void handleExecuteQuery(activePlan.query, { retry: { ...activePlan, id: activePlan.id + '_retry', status: 'planning', error: undefined, recoveryHint: undefined, currentStepIndex: 0,
                        steps: remainingSteps(activePlan).map(step => ({ ...step, status: 'pending' as const, result: undefined, error: undefined })) } }); }
                    : undefined}
              audioLevel={audioLevel} isDark={isDark} />
  );
  const formatRemaining = (endsAt: number) => {
    const secs = Math.max(0, Math.ceil((endsAt - timerNow) / 1000));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };

  const snoozeDue = async (reminder: { id: string; text: string }, minutes: number) => {
    setDueReminders(prev => prev.filter(item => item.id !== reminder.id));
    await desktopBridge.snoozeReminder({ id: reminder.id, text: reminder.text, minutes });
  };

  const liveStatusBar = (activeTimers.length > 0 || dueReminders.length > 0 || clipDrawerOpen) && (
    <div className="space-y-1.5 px-3 pt-2" data-companio-interactive="true">
      {clipDrawerOpen && (
        <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-2.5 text-[11px] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--studio-ink)]">Clipboard history</span>
            <div className="flex items-center gap-2">
              {clipStatus.enabled && clipEntries.length > 0 && (
                <button type="button" onClick={() => void desktopBridge.clearClipboardHistory({ keepPinned: true }).then(() => void refreshClipboardDrawer())}
                  className="text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">Clear unpinned</button>
              )}
              <button type="button" aria-label="Close clipboard history" onClick={() => setClipDrawerOpen(false)}
                className="text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"><X className="h-3.5 w-3.5" /></button>
            </div>
          </div>
          {!clipStatus.enabled ? (
            <div className="flex items-center justify-between gap-2 text-[var(--studio-muted)]">
              <span>Local clipboard history is off (opt-in).</span>
              <button type="button" onClick={() => void desktopBridge.setClipboardHistoryEnabled(true).then(() => void refreshClipboardDrawer())}
                className="rounded border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-0.5 text-[var(--studio-ink)]">Enable</button>
            </div>
          ) : clipEntries.length === 0 ? (
            <p className="text-[var(--studio-muted)]">No copied items saved yet.</p>
          ) : (
            <ul className="max-h-36 overflow-y-auto divide-y divide-[var(--studio-border)]">
              {clipEntries.slice(0, 12).map(entry => (
                <li key={entry.id} className="py-1.5 flex items-center gap-1.5">
                  <span className="flex-1 min-w-0 truncate text-[var(--studio-ink)]" title={entry.text}>{entry.text}</span>
                  {entry.redacted && <span className="text-[10px] text-[var(--studio-warning)] shrink-0">redacted</span>}
                  <button type="button" title="Copy to clipboard" aria-label="Copy entry"
                    onClick={() => void desktopBridge.pasteClipboardEntry(entry.id).then(() => setBubbleText('Copied item back to clipboard.'))}
                    className="p-1 text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"><Copy className="h-3 w-3" /></button>
                  <button type="button" title={entry.pinned ? 'Unpin' : 'Pin'} aria-label={entry.pinned ? 'Unpin entry' : 'Pin entry'}
                    onClick={() => void desktopBridge.pinClipboardEntry(entry.id, !entry.pinned).then(() => void refreshClipboardDrawer())}
                    className={'p-1 ' + (entry.pinned ? 'text-[var(--studio-accent)]' : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]')}><Pin className="h-3 w-3" /></button>
                  <button type="button" title="Delete" aria-label="Delete entry"
                    onClick={() => void desktopBridge.removeClipboardEntry(entry.id).then(() => void refreshClipboardDrawer())}
                    className="p-1 text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"><Trash2 className="h-3 w-3" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {activeTimers.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {activeTimers.map(timer => (
            <span key={timer.key} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--studio-ink)]">
              <Timer className="h-3 w-3 shrink-0" />
              <span>{timer.label}</span>
              <span className="font-mono text-[var(--studio-muted)]">{formatRemaining(timer.endsAt)}</span>
              <button type="button" aria-label={`Cancel ${timer.label}`} onClick={() => agentEngine.cancelTimer(timer.key)}
                className="text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
      {dueReminders.map(reminder => (
        <div key={reminder.id} role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-1.5 text-[11px] text-[var(--studio-ink)]">
          <span className="flex items-center gap-1.5 min-w-0 font-medium">
            <Bell className="h-3 w-3 shrink-0" />
            <span className="truncate">{reminder.late ? 'Missed: ' : ''}{reminder.text}</span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button type="button" onClick={() => void snoozeDue(reminder, 5)} className="rounded px-1.5 py-0.5 border border-[var(--studio-border)] hover:bg-[var(--studio-surface)]">+5m</button>
            <button type="button" onClick={() => void snoozeDue(reminder, 15)} className="rounded px-1.5 py-0.5 border border-[var(--studio-border)] hover:bg-[var(--studio-surface)]">+15m</button>
            <button type="button" onClick={() => void snoozeDue(reminder, 60)} className="rounded px-1.5 py-0.5 border border-[var(--studio-border)] hover:bg-[var(--studio-surface)]">+1h</button>
            <button type="button" onClick={() => setDueReminders(prev => prev.filter(item => item.id !== reminder.id))}
              aria-label="Dismiss reminder" className="rounded px-1.5 py-0.5 text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">Done</button>
          </div>
        </div>
      ))}
    </div>
  );

  const composer = (
    <>
      {liveStatusBar}
      <CompactInput
            onSend={handleExecuteQuery}
            incomingDraft={incomingDraft}
            isProcessing={isProcessing}
            onVoiceToggle={() => handleVoiceToggle()}
            isListening={isListeningVoice}
            isFinishing={isListeningVoice && isFinishingVoice}
            isSpeaking={characterState === 'talking'}
            continuousConversation={settings.voice.continuousConversation === true}
            onStopVoice={() => {
              // Stop applies to the whole current answer, including future streamed sentences.
              mutedRequestRef.current = requestIdRef.current;
              continuousActiveRef.current = false;
              if (followUpTimerRef.current) { clearTimeout(followUpTimerRef.current); followUpTimerRef.current = null; }
              speechService.stopSpeaking();
              setCharacterState(previous => previous === 'sleeping' ? previous : 'idle');
              setAudioLevel(0);
            }}
            onFinishVoice={() => {
              if (isFinishingVoice) return;
              manualFinishRef.current = true;
              continuousActiveRef.current = false;
              setIsFinishingVoice(true);
              setBubbleText('Finishing speech recognition…');
              void speechService.finishListening().then(accepted => {
                if (accepted !== false) return; // Completed or accepted; do not overwrite the transcript.
                setIsFinishingVoice(false);
                setBubbleText('Microphone is starting or could not finish. Try Done again or Cancel.');
              });
            }}
            onCancelVoice={() => {
              continuousActiveRef.current = false;
              speechService.stopListening();
              setIsListeningVoice(false);
              setAudioLevel(0);
              setCharacterState('idle');
              setBubbleText('Recording cancelled.');
            }}
            onToggleContinuous={() => {
              const next = settings.voice.continuousConversation !== true;
              if (!next) {
                continuousActiveRef.current = false;
                if (followUpTimerRef.current) { clearTimeout(followUpTimerRef.current); followUpTimerRef.current = null; }
                speechService.stopListening();
                setIsListeningVoice(false);
              }
              onUpdateSettings({ voice: { ...settings.voice, continuousConversation: next } });
            }}
            voiceTranscript={voiceTranscript}
            voiceAlternatives={voiceAlternatives}
            screenAwarenessEnabled={settings.screenAwareness?.enabled === true}
            isCapturingScreen={isCapturingScreen}
            screenContextSummary={screenContextSummary}
            onCaptureScreen={() => void handleCaptureScreen()}
            onCancelScreenCapture={handleCancelScreenCapture}
            onClearScreenContext={handleClearScreenContext}
            autocompleteItems={autocompleteItems}
            onSnipRegion={isNativeDesktop() ? () => void handleSnipRegion() : undefined}
            onOpenClipboard={isNativeDesktop() ? () => {
              const next = !clipDrawerOpen;
              setClipDrawerOpen(next);
              if (next) void refreshClipboardDrawer();
            } : undefined}
            suggestions={isChat ? [] : historySuggestions}
            isDark={isDark}
          />
    </>
  );
  const approvalDialog = pendingApproval && (
    <ActionApprovalDialog
      plan={pendingApproval}
      onApprove={() => resolveApproval(true)}
      onCancel={() => resolveApproval(false)}
    />
  );

  if (isChat) {
    return (
      <div ref={overlayRootRef} data-theme={isDark ? 'dark' : 'light'} className="chat-screen"
        onKeyDown={event => { if (isActive && event.key === 'Escape') handleDismiss(); }}>
        <ChatScreen live={reply} composer={composer} busy={isProcessing || Boolean(pendingApproval)} turnStartedAt={turnStartedAt}
          onExample={text => setIncomingDraft({ text })}
          onRerun={query => { void handleExecuteQuery(query); }}
          onSaveRoutine={query => {
            const label = query.replace(/[^a-zA-Z0-9 ]+/g, ' ').trim().slice(0, 24) || 'Saved';
            void desktopBridge.saveRoutine({ name: label, commands: [query], time: '', repeat: '', trigger: '', enabled: true })
              .then(res => setBubbleText(res.success ? `Saved “${label}” as a routine in Workspaces.` : (res.error || 'Could not save routine.')));
          }}
          onNewThread={() => { handleDismiss(); dbService.selectThread('t_' + crypto.randomUUID()); }} />
        {approvalDialog}
      </div>
    );
  }

  return (
    <div
      ref={overlayRootRef}
      data-theme={isDark ? 'dark' : 'light'}
      className={`companio-overlay pointer-events-none relative w-full h-full flex flex-col items-end justify-end p-3 select-none overflow-hidden box-border ${
        isClosing ? 'companio-overlay--closing' : ''
      } ${isHiddenDoc || isSleeping ? 'companio-paused' : ''}`}
    >
      <div className="overlay-stack" data-appearance={characterMode ? 'character' : 'minimal'} inert={Boolean(pendingApproval)}>
      {isInputOpen && (
        <section className="overlay-panel" data-companio-interactive="true" aria-label="Companio assistant">
          <header className="overlay-panel-header">
            <img src={import.meta.env.BASE_URL + 'companio-icon.svg'} className="h-6 w-6" alt="" />
            <span className="font-semibold text-xs">Companio</span>
            <div className="overlay-panel-header-actions">
              {moveHandle}
              <button type="button" className="overlay-icon-button" onClick={handleToggleSleep} aria-label="Put Companio to sleep" title="Sleep mode"><Moon className="w-4 h-4" /></button>
              <button type="button" className="overlay-icon-button" onClick={onOpenDashboard} aria-label="Open Settings Dashboard" title="Open Control Center"><Settings className="w-4 h-4" /></button>
              <button type="button" className="overlay-icon-button" onClick={() => handleDismiss()} aria-label="Close chat" title={'Close chat (Esc or ' + settings.activationShortcut + ')'}><X className="w-4 h-4" /></button>
              <button type="button" className="overlay-icon-button" onClick={() => { handleDismiss(); void desktopBridge.quitApp(); }} aria-label="Quit Companio" title="Quit Companio"><Power className="w-4 h-4" /></button>
            </div>
          </header>
          <div className="overlay-panel-body">
            {reply}
          </div>
          {composer}
        </section>
      )}
      {characterMode ? (
        <div className="overlay-character-dock">
          {!isInputOpen && <div className="overlay-character-grip" data-companio-interactive="true">{moveHandle}</div>}
          <div role="button" tabIndex={0} className="companio-character pointer-events-auto cursor-pointer"
            data-companio-interactive="true" data-state={isSleeping ? 'sleeping' : characterState}
            aria-label={isSleeping ? 'Wake Companio' : 'Open Companio command bar'}
            title="Click to talk · Drag to move"
            onPointerDown={e => beginDragPointer(e, false)} onPointerMove={moveDragPointer}
            onPointerUp={endDragPointer} onPointerCancel={endDragPointer} onClick={handleCharacterTouch}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); handleCharacterTouch(); }
            }}>
            <CharacterRenderer characterId={settings.characterId} state={isSleeping ? 'sleeping' : characterState}
              reactionId={reactionId} scale={overlayScale} audioLevel={audioLevel} paused={isHiddenDoc || isSleeping} />
          </div>
        </div>
      ) : !isInputOpen && (
        <div className="overlay-launcher" data-companio-interactive="true" data-state={isSleeping ? 'sleeping' : characterState}>
          {moveHandle}
          <button type="button" onClick={handleCharacterTouch} title={'Ask Companio (' + settings.activationShortcut + ')'}
            aria-label={isSleeping ? 'Wake Companio' : 'Ask Companio'} className="overlay-launcher-action">
            <img src={import.meta.env.BASE_URL + 'companio-icon.svg'} alt="" />
            <span>{isSleeping ? 'Wake Companio' : 'Ask Companio'}</span>
          </button>
        </div>
      )}
      </div>

      {approvalDialog}
    </div>
  );
};
