import { useState, useEffect, useRef, ReactNode } from 'react';
import { 
  Shuffle, 
  Settings, 
  Copy, 
  Check, 
  Sliders, 
  Crosshair, 
  Target, 
  Bomb, 
  Shield, 
  Tv, 
  Flame, 
  Zap, 
  Compass, 
  Cpu, 
  ChevronUp, 
  AlertTriangle, 
  BookOpen, 
  HelpCircle,
  Dices,
  Lock,
  Unlock,
  RefreshCw,
  Volume2,
  VolumeX,
  Undo2,
  Redo2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ITEMS, WARBONDS, LoadoutItem, Warbond } from './data';
import { sound } from './sound';

type LoadoutState = {
  primary: LoadoutItem | null;
  secondary: LoadoutItem | null;
  throwable: LoadoutItem | null;
  armor: LoadoutItem | null;
  stratagems: LoadoutItem[];
  booster: LoadoutItem | null;
};

type LockedSlotsState = {
  primary: boolean;
  secondary: boolean;
  throwable: boolean;
  armor: boolean;
  booster: boolean;
  stratagems: [boolean, boolean, boolean, boolean];
};

const STORAGE_KEYS_KEY = 'hd2_enabled_keys_v2';
const STORAGE_SOUND_KEY = 'hd2_sound_enabled_v1';

export default function App() {
  // Enabled keys state (warbonds, slots, constraints, legacy filters)
  const [enabledKeys, setEnabledKeys] = useState<string[]>([]);
  const [isRolling, setIsRolling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showFilters, setShowFilters] = useState(true);
  const [isUltraRandom, setIsUltraRandom] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SOUND_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  // Active loadout state
  const [loadout, setLoadout] = useState<LoadoutState>({
    primary: null,
    secondary: null,
    throwable: null,
    armor: null,
    stratagems: [],
    booster: null,
  });

  // Per-slot lock state (including individual stratagem slots)
  const [lockedSlots, setLockedSlots] = useState<LockedSlotsState>({
    primary: false,
    secondary: false,
    throwable: false,
    armor: false,
    booster: false,
    stratagems: [false, false, false, false],
  });

  // Roll history (Undo / Redo)
  const [history, setHistory] = useState<LoadoutState[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const loadoutRef = useRef<LoadoutState>(loadout);
  loadoutRef.current = loadout;
  const lockedRef = useRef<LockedSlotsState>(lockedSlots);
  lockedRef.current = lockedSlots;

  const ALL_KEYS = [
    ...WARBONDS.map(w => w.id),
    "attachments", "limited",
    "loadout-armor", "loadout-backpack", "loadout-booster", "loadout-defensive",
    "loadout-offensive", "loadout-primary", "loadout-secondary", "loadout-support",
    "loadout-throwable", "singlebackpack", "singlesupport"
  ];

  // Load URL state or localStorage on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sParam = params.get('s');
    let loadedKeys = [...ALL_KEYS];

    if (sParam) {
      try {
        const decoded = decodeURIComponent(sParam);
        const parsed = JSON.parse(decoded);
        if (parsed && Array.isArray(parsed.c)) {
          loadedKeys = parsed.c;
        }
      } catch (e) {
        console.error("Ошибка парсинга URL параметров:", e);
      }
    } else {
      try {
        const saved = localStorage.getItem(STORAGE_KEYS_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) loadedKeys = parsed;
        }
      } catch {}
    }
    
    setEnabledKeys(loadedKeys);
    const initial = computeRandomLoadout(loadoutRef.current, loadedKeys, false, lockedRef.current);
    setLoadout(initial);
    setHistory([initial]);
    setHistoryIndex(0);
  }, []);

 // 1. Функция получения случайного индекса с защитой от предсказуемости
  const getRandomIndex = (max: number): number => {
    if (max <= 0) return 0;
    const cryptoObj = window.crypto || (window as any).msCrypto;
    if (cryptoObj && cryptoObj.getRandomValues) {
      const randomBuffer = new Uint32Array(1);
      cryptoObj.getRandomValues(randomBuffer);
      return randomBuffer[0] % max;
    }
    return Math.floor(Math.random() * max);
  };

  // 2. Алгоритм тасования Фишера — Йетса (гарантирует хаотичность)
  const shuffleArray = <T,>(array: T[]): T[] => {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = getRandomIndex(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  // 3. Выбор случайного предмета
  const selectRandom = (pool: LoadoutItem[], fallback: LoadoutItem): LoadoutItem => {
    if (pool.length === 0) return fallback;
    const index = getRandomIndex(pool.length);
    return pool[index];
  };

  // 4. Логика распределения стратагем
  // Режим 1 (singleSupport/singleBackpack = true): не более 1 оружия поддержки и 1 рюкзака.
  // Режим 2 (оба флага = false): полный рандом без ограничений по категориям.
  // Однопроходный алгоритм: при ограничении "не больше 1 на категорию" жадный проход
  // по случайной перестановке пула ВСЕГДА даёт максимально возможное количество
  // предметов за один раз — повторные попытки (было до 500) тут ничего не меняют,
  // кроме лишней нагрузки, поэтому от retry-цикла отказываемся.
  const rollStratagems = (
    pool: LoadoutItem[],
    count = 4,
    singleSupport: boolean,
    singleBackpack: boolean
  ): LoadoutItem[] => {
    const shuffled = shuffleArray(pool);
    const result: LoadoutItem[] = [];
    let supportUsed = false;
    let backpackUsed = false;

    for (const item of shuffled) {
      if (result.length >= count) break;

      if (item.category === 'support') {
        if (singleSupport && supportUsed) continue;
      }
      if (item.category === 'backpack') {
        if (singleBackpack && backpackUsed) continue;
      }

      result.push(item);
      if (item.category === 'support') supportUsed = true;
      if (item.category === 'backpack') backpackUsed = true;
    }

    // Если пул слишком мал/однобок и после первого прохода не набрали нужное
    // количество (например все оставшиеся предметы — второй support при singleSupport),
    // добираем недостающее из оставшихся предметов пула, уже без ограничений,
    // чтобы слоты не оставались пустыми.
    if (result.length < count && result.length < pool.length) {
      const usedIds = new Set(result.map(r => r.id));
      for (const item of shuffled) {
        if (result.length >= count) break;
        if (usedIds.has(item.id)) continue;
        result.push(item);
        usedIds.add(item.id);
      }
    }

    return result;
  };

  const computeRandomLoadout = (
    prev: LoadoutState,
    keys: string[],
    forceUltra: boolean,
    locks: LockedSlotsState
  ): LoadoutState => {
    const newLoadout: LoadoutState = { ...prev, stratagems: [...prev.stratagems] };

    const isItemEnabled = (item: LoadoutItem) => {
      if (forceUltra) return true;
      return keys.includes(item.warbond);
    };

    if (!locks.primary) {
      if (keys.includes('loadout-primary') || forceUltra) {
        const pool = ITEMS.filter(i => i.category === 'primary' && isItemEnabled(i));
        newLoadout.primary = selectRandom(pool, ITEMS.find(i => i.id === 'liberator')!);
      } else if (!newLoadout.primary) {
        newLoadout.primary = ITEMS.find(i => i.id === 'liberator')!;
      }
    }

    if (!locks.secondary) {
      if (keys.includes('loadout-secondary') || forceUltra) {
        const pool = ITEMS.filter(i => i.category === 'secondary' && isItemEnabled(i));
        newLoadout.secondary = selectRandom(pool, ITEMS.find(i => i.id === 'peacemaker')!);
      } else if (!newLoadout.secondary) {
        newLoadout.secondary = ITEMS.find(i => i.id === 'peacemaker')!;
      }
    }

    if (!locks.throwable) {
      if (keys.includes('loadout-throwable') || forceUltra) {
        const pool = ITEMS.filter(i => i.category === 'throwable' && isItemEnabled(i));
        newLoadout.throwable = selectRandom(pool, ITEMS.find(i => i.id === 'high-explosive')!);
      } else if (!newLoadout.throwable) {
        newLoadout.throwable = ITEMS.find(i => i.id === 'high-explosive')!;
      }
    }

    if (!locks.armor) {
      if (keys.includes('loadout-armor') || forceUltra) {
        const armorPool = ITEMS.filter(i => i.category === 'armor' && isItemEnabled(i));
        newLoadout.armor = selectRandom(armorPool, ITEMS.find(i => i.id === 'b-01-tactical')!);
      } else if (!newLoadout.armor) {
        newLoadout.armor = ITEMS.find(i => i.id === 'b-01-tactical')!;
      }
    }

    if (!locks.booster) {
      if (keys.includes('loadout-booster') || forceUltra) {
        const pool = ITEMS.filter(i => i.category === 'booster' && isItemEnabled(i));
        newLoadout.booster = selectRandom(pool, ITEMS.find(i => i.id === 'booster-space-optimization')!);
      } else if (!newLoadout.booster) {
        newLoadout.booster = ITEMS.find(i => i.id === 'booster-space-optimization')!;
      }
    }

    let stratPool: LoadoutItem[] = [];
    if (keys.includes('loadout-support') || forceUltra) {
      stratPool.push(...ITEMS.filter(i => i.category === 'support' && isItemEnabled(i)));
    }
    if (keys.includes('loadout-backpack') || forceUltra) {
      stratPool.push(...ITEMS.filter(i => i.category === 'backpack' && isItemEnabled(i)));
    }
    if (keys.includes('loadout-offensive') || forceUltra) {
      stratPool.push(...ITEMS.filter(i => i.category === 'offensive' && isItemEnabled(i)));
    }
    if (keys.includes('loadout-defensive') || forceUltra) {
      stratPool.push(...ITEMS.filter(i => i.category === 'defensive' && isItemEnabled(i)));
    }

    if (stratPool.length > 0) {
      const singleSupport = forceUltra ? false : keys.includes('singlesupport');
      const singleBackpack = forceUltra ? false : keys.includes('singlebackpack');
      const resultStrats: (LoadoutItem | null)[] = [null, null, null, null];
      const usedIds = new Set<string>();
      let supportUsed = false;
      let backpackUsed = false;

      for (let i = 0; i < 4; i++) {
        if (locks.stratagems[i] && prev.stratagems[i]) {
          const lockedItem = prev.stratagems[i];
          resultStrats[i] = lockedItem;
          usedIds.add(lockedItem.id);
          if (lockedItem.category === 'support') supportUsed = true;
          if (lockedItem.category === 'backpack') backpackUsed = true;
        }
      }

      const unlockedIndices = [0, 1, 2, 3].filter(i => resultStrats[i] === null);
      const availablePool = stratPool.filter(item => !usedIds.has(item.id));
      const shuffled = shuffleArray(availablePool.length > 0 ? availablePool : stratPool);

      for (const idx of unlockedIndices) {
        let picked: LoadoutItem | undefined;
        for (const cand of shuffled) {
          if (usedIds.has(cand.id)) continue;
          if (cand.category === 'support' && singleSupport && supportUsed) continue;
          if (cand.category === 'backpack' && singleBackpack && backpackUsed) continue;
          picked = cand;
          break;
        }
        if (!picked) {
          picked = shuffled.find(c => !usedIds.has(c.id)) || shuffled[0];
        }
        if (picked) {
          resultStrats[idx] = picked;
          usedIds.add(picked.id);
          if (picked.category === 'support') supportUsed = true;
          if (picked.category === 'backpack') backpackUsed = true;
        }
      }
      newLoadout.stratagems = resultStrats.filter((s): s is LoadoutItem => s !== null);
    } else if (newLoadout.stratagems.length === 0) {
      newLoadout.stratagems = ITEMS.filter(i => i.category === 'offensive').slice(0, 4);
    }

    return newLoadout;
  };

  const pushHistory = (entry: LoadoutState) => {
    setHistory(prev => {
      const sliced = prev.slice(0, historyIndex + 1);
      const next = [...sliced, entry].slice(-15);
      setHistoryIndex(next.length - 1);
      return next;
    });
  };

  const triggerRandomization = (keys: string[], forceUltra: boolean = isUltraRandom, recordHistory = false) => {
    const next = computeRandomLoadout(loadoutRef.current, keys, forceUltra, lockedRef.current);
    setLoadout(next);
    if (recordHistory) {
      pushHistory(next);
    }
  };

  const rerollSlot = (category: string, index?: number) => {
    setLoadout(prev => {
      const newLoadout = { ...prev };
      const isItemEnabled = (item: LoadoutItem) => {
        if (isUltraRandom) return true;
        return enabledKeys.includes(item.warbond);
      };

      if (category === 'primary') {
        const pool = ITEMS.filter(i => i.category === 'primary' && isItemEnabled(i));
        newLoadout.primary = selectRandom(pool, ITEMS.find(i => i.id === 'liberator')!);
      } else if (category === 'secondary') {
        const pool = ITEMS.filter(i => i.category === 'secondary' && isItemEnabled(i));
        newLoadout.secondary = selectRandom(pool, ITEMS.find(i => i.id === 'peacemaker')!);
      } else if (category === 'throwable') {
        const pool = ITEMS.filter(i => i.category === 'throwable' && isItemEnabled(i));
        newLoadout.throwable = selectRandom(pool, ITEMS.find(i => i.id === 'high-explosive')!);
      } else if (category === 'armor') {
        const pool = ITEMS.filter(i => i.category === 'armor' && isItemEnabled(i));
        newLoadout.armor = selectRandom(pool, ITEMS.find(i => i.id === 'b-01-tactical')!);
      } else if (category === 'helmet') {
        const pool = ITEMS.filter(i => i.category === 'helmet' && isItemEnabled(i));
        newLoadout.helmet = selectRandom(pool, ITEMS.find(i => i.id === 'b-01-tactical-helmet')!);
      } else if (category === 'cape') {
        const pool = ITEMS.filter(i => i.category === 'cape' && isItemEnabled(i));
        newLoadout.cape = selectRandom(pool, ITEMS.find(i => i.id === 'will-of-people')!);
      } else if (category === 'booster') {
        const pool = ITEMS.filter(i => i.category === 'booster' && isItemEnabled(i));
        newLoadout.booster = selectRandom(pool, ITEMS.find(i => i.id === 'booster-space-optimization')!);
      } else if (category === 'stratagem' && typeof index === 'number') {
        let stratPool: LoadoutItem[] = [];
        if (enabledKeys.includes('loadout-support') || isUltraRandom) {
          stratPool.push(...ITEMS.filter(i => i.category === 'support' && isItemEnabled(i)));
        }
        if (enabledKeys.includes('loadout-backpack') || isUltraRandom) {
          stratPool.push(...ITEMS.filter(i => i.category === 'backpack' && isItemEnabled(i)));
        }
        if (enabledKeys.includes('loadout-offensive') || isUltraRandom) {
          stratPool.push(...ITEMS.filter(i => i.category === 'offensive' && isItemEnabled(i)));
        }
        if (enabledKeys.includes('loadout-defensive') || isUltraRandom) {
          stratPool.push(...ITEMS.filter(i => i.category === 'defensive' && isItemEnabled(i)));
        }

        if (stratPool.length > 0) {
          const singleSupport = isUltraRandom ? false : enabledKeys.includes('singlesupport');
          const singleBackpack = isUltraRandom ? false : enabledKeys.includes('singlebackpack');
          
          const otherStrats = newLoadout.stratagems.filter((_, idx) => idx !== index);
          const otherIds = otherStrats.map(s => s.id);

          let filteredPool = stratPool.filter(item => !otherIds.includes(item.id));
          if (filteredPool.length === 0) filteredPool = stratPool;

          // Сразу вычисляем, заняты ли ограниченные категории другими слотами —
          // и одним проходом фильтруем допустимых кандидатов, без угадывания вслепую.
          const supportTaken = singleSupport && otherStrats.some(s => s.category === 'support');
          const backpackTaken = singleBackpack && otherStrats.some(s => s.category === 'backpack');

          let allowedPool = filteredPool.filter(item => {
            if (item.category === 'support' && supportTaken) return false;
            if (item.category === 'backpack' && backpackTaken) return false;
            return true;
          });
          if (allowedPool.length === 0) allowedPool = filteredPool;

          const selected = selectRandom(allowedPool, allowedPool[0]);

          const updatedStrats = [...newLoadout.stratagems];
          updatedStrats[index] = selected;
          newLoadout.stratagems = updatedStrats;
        }
      }

      return newLoadout;
    });
  };

  const handleRandomize = () => {
    if (isRolling) return;
    setIsRolling(true);

    let rollCount = 0;
    const maxRolls = 10;

    const interval = setInterval(() => {
      triggerRandomization(enabledKeys, isUltraRandom, false);
      sound.tick(soundEnabled);
      rollCount++;
      if (rollCount >= maxRolls) {
        clearInterval(interval);
        setIsRolling(false);
        triggerRandomization(enabledKeys, isUltraRandom, true);
        sound.confirm(soundEnabled);
      }
    }, 60);
  };

  const toggleSlotLock = (slot: keyof Omit<LockedSlotsState, 'stratagems'>) => {
    setLockedSlots(prev => {
      const nextVal = !prev[slot];
      sound.lock(soundEnabled, nextVal);
      return { ...prev, [slot]: nextVal };
    });
  };

  const toggleStratagemLock = (index: number) => {
    setLockedSlots(prev => {
      const nextStrats: [boolean, boolean, boolean, boolean] = [...prev.stratagems] as [boolean, boolean, boolean, boolean];
      nextStrats[index] = !nextStrats[index];
      sound.lock(soundEnabled, nextStrats[index]);
      return { ...prev, stratagems: nextStrats };
    });
  };

  const handleUndo = () => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    setLoadout(history[nextIdx]);
    sound.click(soundEnabled);
  };

  const handleRedo = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setLoadout(history[nextIdx]);
    sound.click(soundEnabled);
  };

  const toggleSound = () => {
    setSoundEnabled(prev => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_SOUND_KEY, String(next));
      } catch {}
      if (next) sound.click(true);
      return next;
    });
  };

  const toggleKey = (key: string) => {
    sound.click(soundEnabled);
    setEnabledKeys(prev => {
      const next = prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key];
      updateUrl(next);
      return next;
    });
  };

  const updateUrl = (keys: string[]) => {
    try {
      localStorage.setItem(STORAGE_KEYS_KEY, JSON.stringify(keys));
    } catch {}
    const sObject = {
      v: 2,
      c: keys,
      wu: []
    };
    const sString = JSON.stringify(sObject);
    const sEncoded = encodeURIComponent(sString);
    const newUrl = `${window.location.origin}${window.location.pathname}?v=1783965518613&s=${sEncoded}`;
    window.history.replaceState(null, '', newUrl);
  };

  const handleCopyLink = () => {
    const sObject = {
      v: 2,
      c: enabledKeys,
      wu: []
    };
    const sString = JSON.stringify(sObject);
    const sEncoded = encodeURIComponent(sString);
    const shareUrl = `${window.location.origin}${window.location.pathname}?v=1783965518613&s=${sEncoded}`;

    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const setAllWarbonds = (enable: boolean) => {
    const warbondIds = WARBONDS.map(w => w.id);
    setEnabledKeys(prev => {
      let next = prev.filter(k => !warbondIds.includes(k));
      if (enable) {
        next = [...next, ...warbondIds];
      }
      updateUrl(next);
      return next;
    });
  };

  const setAllSlots = (enable: boolean) => {
    const slotKeys = [
      "loadout-primary", "loadout-secondary", "loadout-throwable", "loadout-armor", 
      "loadout-booster", "loadout-support", "loadout-backpack", "loadout-offensive", 
      "loadout-defensive"
    ];
    setEnabledKeys(prev => {
      let next = prev.filter(k => !slotKeys.includes(k));
      if (enable) {
        next = [...next, ...slotKeys];
      }
      updateUrl(next);
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-[#07080a] text-neutral-100 font-sans selection:bg-[#FFE000] selection:text-black overflow-x-hidden pb-12">
      {/* HAZARD TOP BAR */}
      <div className="h-2 bg-gradient-to-r from-[#FFE000] via-black to-[#FFE000] bg-[size:20px_20px] animate-[pulse_3s_infinite]" />

      {/* HEADER SECTION */}
      <header className="max-w-7xl mx-auto px-4 pt-8 pb-4 text-center border-b border-neutral-800/60">
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-neutral-900 border border-neutral-800 rounded-full mb-3">
          <span className="w-2 h-2 rounded-full bg-[#FFE000] animate-ping" />
          <span className="text-[10px] uppercase font-mono tracking-widest text-[#FFE000]">
            Спутник Супер-Земли подключен
          </span>
        </div>

        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight text-white font-display mb-2 drop-shadow-[0_4px_12px_rgba(255,224,0,0.15)]">
          HELLDIVERS 2 <span className="text-[#FFE000]">ГЕНЕРАТОР СНАРЯЖЕНИЯ</span>
        </h1>
        <p className="text-sm md:text-base text-neutral-400 font-mono max-w-2xl mx-auto uppercase tracking-wide">
          Случайный подбор снаряжения с точной локализацией на русском языке
        </p>

        {/* TOP STATUS METER */}
        <div className="mt-4 flex flex-wrap justify-center items-center gap-4 text-xs text-neutral-500 font-mono">
          <div>
            АКТИВНО ПРЕДМЕТОВ: <span className="text-white font-bold">{ITEMS.length}</span>
          </div>
          <div className="hidden sm:block text-neutral-700">|</div>
          <div>
            АКТИВНО ЗАСЛУГ: <span className="text-white font-bold">
              {WARBONDS.filter(w => enabledKeys.includes(w.id)).length} / {WARBONDS.length}
            </span>
          </div>
          <div className="hidden sm:block text-neutral-700">|</div>
          <div className="flex items-center gap-1.5">
            <span className="text-[#FFE000] font-bold">●</span> ЛОКАЛИЗАЦИЯ: ОФИЦИАЛЬНАЯ РУССКАЯ
          </div>
        </div>
      </header>

      {/* CORE CONTROL HUB */}
      <section className="max-w-7xl mx-auto px-4 py-8">
        <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-4 mb-10 bg-[#07090c] p-4 border border-neutral-800/60">
          <div className="flex flex-col sm:flex-row items-stretch gap-4 flex-1">
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.99 }}
              id="randomize-button"
              onClick={handleRandomize}
              disabled={isRolling}
              className="px-8 py-5 bg-[#FFE000] text-black font-extrabold uppercase text-base rounded-none shadow-[0_0_20px_rgba(255,224,0,0.2)] hover:shadow-[0_0_35px_rgba(255,224,0,0.45)] transition-all flex items-center justify-center gap-3 border-2 border-transparent hover:border-white cursor-pointer group disabled:opacity-80 disabled:cursor-wait min-w-[280px]"
            >
              <Shuffle className={`w-5 h-5 group-hover:rotate-180 transition-transform duration-500 ${isRolling ? 'animate-spin' : ''}`} />
              <span>{isRolling ? 'ПОДБОР СНАРЯЖЕНИЯ...' : 'ГЕНЕРИРОВАТЬ СНАРЯЖЕНИЕ'}</span>
            </motion.button>

            <button
              id="ultra-random-toggle"
              onClick={() => {
                const newVal = !isUltraRandom;
                setIsUltraRandom(newVal);
                sound.click(soundEnabled);
                triggerRandomization(enabledKeys, newVal, true);
              }}
              className={`px-6 py-5 border text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2.5 transition-all relative overflow-hidden cursor-pointer sm:min-w-[210px] ${
                isUltraRandom 
                  ? 'bg-red-950/25 border-red-500/80 text-red-400 shadow-[0_0_15px_rgba(239,68,68,0.25)]' 
                  : 'bg-neutral-950 hover:bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-neutral-200'
              }`}
              title="Игнорирует любые лимиты (напр. одно оружие поддержки и один рюкзак) и выбирает снаряжение из всей игры без учета выбранных фильтров!"
            >
              {isUltraRandom ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-red-500 animate-pulse" />
                  <span>УЛЬТРА-ХАОС: АКТИВЕН</span>
                  <span className="absolute inset-x-0 bottom-0 h-[3px] bg-gradient-to-r from-red-500 via-yellow-500 to-red-500 animate-pulse"></span>
                </>
              ) : (
                <>
                  <Dices className="w-4 h-4 text-neutral-500" />
                  <span>РЕЖИМ УЛЬТРА-ХАОСА</span>
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {/* HISTORY UNDO / REDO */}
            <div className="flex border border-neutral-800 bg-neutral-950">
              <button
                onClick={handleUndo}
                disabled={historyIndex <= 0}
                className="px-3.5 py-5 hover:bg-neutral-900 text-neutral-300 disabled:text-neutral-700 disabled:cursor-not-allowed cursor-pointer transition-colors border-r border-neutral-800"
                title="Предыдущая сборка"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                onClick={handleRedo}
                disabled={historyIndex >= history.length - 1}
                className="px-3.5 py-5 hover:bg-neutral-900 text-neutral-300 disabled:text-neutral-700 disabled:cursor-not-allowed cursor-pointer transition-colors"
                title="Следующая сборка"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            {/* SOUND TOGGLE */}
            <button
              onClick={toggleSound}
              className={`px-4 py-5 border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                soundEnabled
                  ? 'bg-neutral-950 hover:bg-neutral-900 border-neutral-800 text-[#FFE000]'
                  : 'bg-neutral-950 hover:bg-neutral-900 border-neutral-800 text-neutral-600'
              }`}
              title={soundEnabled ? 'Выключить звуки терминала' : 'Включить звуки терминала'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              id="share-link-button"
              onClick={handleCopyLink}
              className="flex-1 sm:flex-initial px-5 py-5 bg-neutral-950 hover:bg-neutral-900 border border-neutral-800 text-white font-bold uppercase text-xs tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors"
              title="Скопировать ссылку со всеми выбранными фильтрами"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-green-500" />
                  <span className="text-green-500">ССЫЛКА СКОПИРОВАНА</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[#FFE000]" />
                  <span>ПОДЕЛИТЬСЯ ФИЛЬТРАМИ</span>
                </>
              )}
            </button>

            <button
              id="toggle-filters-button"
              onClick={() => setShowFilters(!showFilters)}
              className={`px-5 py-5 border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                showFilters 
                  ? 'bg-[#FFE000]/10 border-[#FFE000]/60 text-[#FFE000]' 
                  : 'bg-neutral-950 hover:bg-neutral-900 border-neutral-800 text-white'
              }`}
            >
              <Sliders className="w-4 h-4" />
              <span className="hidden md:inline">{showFilters ? 'СКРЫТЬ ФИЛЬТРЫ' : 'ПОКАЗАТЬ ФИЛЬТРЫ'}</span>
              <span className="md:hidden">ФИЛЬТРЫ</span>
            </button>
          </div>
        </div>

        {/* LAYOUT GRID */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LOADOUT CARDS DISPLAY */}
          <div className={`space-y-8 ${showFilters ? 'lg:col-span-8' : 'lg:col-span-12'}`}>
            
            {/* WEAPONS & TACTICAL SUITE */}
            <div>
              <div className="flex items-center gap-2 mb-4 border-l-4 border-[#FFE000] pl-3">
                <h3 className="font-display font-extrabold text-xl uppercase tracking-wider text-white">
                  ТАКТИЧЕСКИЙ АРСЕНАЛ
                </h3>
                <span className="text-[10px] font-mono text-neutral-500 bg-neutral-900 border border-neutral-800 px-2 py-0.5 rounded">
                  ОРУЖИЕ И ЭКИПИРОВКА
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* PRIMARY WEAPON CARD */}
                <LoadoutCard
                  categoryName="ОСНОВНОЕ ОРУЖИЕ"
                  item={loadout.primary}
                  icon={<Crosshair className="w-4 h-4" />}
                  isRolling={isRolling}
                  locked={lockedSlots.primary}
                  onToggleLock={() => toggleSlotLock('primary')}
                  onReroll={() => {
                    sound.click(soundEnabled);
                    rerollSlot('primary');
                  }}
                />

                {/* SECONDARY WEAPON CARD */}
                <LoadoutCard
                  categoryName="ВСП_ ОРУЖИЕ"
                  item={loadout.secondary}
                  icon={<Target className="w-4 h-4" />}
                  isRolling={isRolling}
                  locked={lockedSlots.secondary}
                  onToggleLock={() => toggleSlotLock('secondary')}
                  onReroll={() => {
                    sound.click(soundEnabled);
                    rerollSlot('secondary');
                  }}
                />

                {/* THROWABLE CARD */}
                <LoadoutCard
                  categoryName="ГРАНАТА"
                  item={loadout.throwable}
                  icon={<Bomb className="w-4 h-4" />}
                  isRolling={isRolling}
                  locked={lockedSlots.throwable}
                  onToggleLock={() => toggleSlotLock('throwable')}
                  onReroll={() => {
                    sound.click(soundEnabled);
                    rerollSlot('throwable');
                  }}
                />
              </div>
            </div>

            {/* STRATAGEMS SECTION */}
            <div>
              <div className="flex items-center gap-2 mb-4 border-l-4 border-[#FFE000] pl-3">
                <h3 className="font-display font-extrabold text-xl uppercase tracking-wider text-white">
                  СУПЕР-РАЗРУШИТЕЛЬНЫЕ СТРАТАГЕМЫ
                </h3>
                <span className="text-[10px] font-mono text-neutral-500 bg-neutral-900 border border-neutral-800 px-2 py-0.5 rounded">
                  ПОДДЕРЖКА С ОРБИТЫ
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, index) => {
                  const strat = loadout.stratagems[index] || null;
                  return (
                    <LoadoutCard
                      key={`strat-${index}`}
                      categoryName={`СТРАТАГЕМА ${index + 1}`}
                      item={strat}
                      icon={<Zap className="w-4 h-4 text-[#FFE000]" />}
                      isRolling={isRolling}
                      isStratagem={true}
                      locked={lockedSlots.stratagems[index]}
                      onToggleLock={() => toggleStratagemLock(index)}
                      onReroll={() => {
                        sound.click(soundEnabled);
                        rerollSlot('stratagem', index);
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {/* ARMOR & BOOSTER SECTION */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* BODY ARMOR CARD */}
              <div>
                <div className="flex items-center gap-2 mb-4 border-l-4 border-[#FFE000] pl-3">
                  <h3 className="font-display font-extrabold text-xl uppercase tracking-wider text-white">
                    БРОНЕКОМПЛЕКТ «ПАТРИОТ»
                  </h3>
                </div>
                <LoadoutCard
                  categoryName="КОМПЛЕКТ БРОНИ"
                  item={loadout.armor}
                  icon={<Shield className="w-4 h-4" />}
                  isRolling={isRolling}
                  locked={lockedSlots.armor}
                  onToggleLock={() => toggleSlotLock('armor')}
                  onReroll={() => {
                    sound.click(soundEnabled);
                    rerollSlot('armor');
                  }}
                />
              </div>

              {/* BOOSTER CARD */}
              <div>
                <div className="flex items-center gap-2 mb-4 border-l-4 border-[#FFE000] pl-3">
                  <h3 className="font-display font-extrabold text-xl uppercase tracking-wider text-white">
                    УСИЛЕНИЕ ДЕСАНТНОЙ КАПСУЛЫ
                  </h3>
                </div>
                <LoadoutCard
                  categoryName="МИССИОННЫЙ БУСТЕР"
                  item={loadout.booster}
                  icon={<Flame className="w-4 h-4 text-orange-500" />}
                  isRolling={isRolling}
                  locked={lockedSlots.booster}
                  onToggleLock={() => toggleSlotLock('booster')}
                  onReroll={() => {
                    sound.click(soundEnabled);
                    rerollSlot('booster');
                  }}
                />
              </div>
            </div>

          </div>

          {/* FILTERS / SETTINGS PANEL */}
          <AnimatePresence>
            {showFilters && (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                className="lg:col-span-4 space-y-6"
              >
                <div className="bg-[#0e1014] border border-neutral-800 p-6 rounded-none space-y-6 sticky top-6">
                  <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
                    <div className="flex items-center gap-2">
                      <Settings className="w-5 h-5 text-[#FFE000]" />
                      <h3 className="font-display font-bold text-lg uppercase tracking-wide text-white">
                        НАСТРОЙКИ ПОДБОРА
                      </h3>
                    </div>
                    <span className="text-[10px] font-mono text-[#FFE000] bg-[#FFE000]/10 border border-[#FFE000]/20 px-2 py-0.5 uppercase">
                      Панель HUD
                    </span>
                  </div>

                  {/* SLOTS CONTROL GROUP */}
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-mono font-bold uppercase text-neutral-400 tracking-wider">
                        1. ВКЛЮЧИТЬ В РАНДОМ:
                      </h4>
                      <div className="flex gap-2 text-[10px] font-mono">
                        <button 
                          onClick={() => setAllSlots(true)}
                          className="text-[#FFE000] hover:underline cursor-pointer"
                        >
                          ВСЕ
                        </button>
                        <span className="text-neutral-700">/</span>
                        <button 
                          onClick={() => setAllSlots(false)}
                          className="text-neutral-500 hover:underline cursor-pointer"
                        >
                          СБРОСИИЬ
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <FilterCheckbox
                        id="loadout-primary"
                        label="Основное оружие"
                        checked={enabledKeys.includes('loadout-primary')}
                        onChange={() => toggleKey('loadout-primary')}
                      />
                      <FilterCheckbox
                        id="loadout-secondary"
                        label="Вспомогательное оружие"
                        checked={enabledKeys.includes('loadout-secondary')}
                        onChange={() => toggleKey('loadout-secondary')}
                      />
                      <FilterCheckbox
                        id="loadout-throwable"
                        label="Граната"
                        checked={enabledKeys.includes('loadout-throwable')}
                        onChange={() => toggleKey('loadout-throwable')}
                      />
                      <FilterCheckbox
                        id="loadout-armor"
                        label="Комплект брони"
                        checked={enabledKeys.includes('loadout-armor')}
                        onChange={() => toggleKey('loadout-armor')}
                      />
                      <FilterCheckbox
                        id="loadout-support"
                        label="Оружие поддержки (Стратагема)"
                        checked={enabledKeys.includes('loadout-support')}
                        onChange={() => toggleKey('loadout-support')}
                      />
                      <FilterCheckbox
                        id="loadout-backpack"
                        label="Ранец / Рюкзак (Стратагема)"
                        checked={enabledKeys.includes('loadout-backpack')}
                        onChange={() => toggleKey('loadout-backpack')}
                      />
                      <FilterCheckbox
                        id="loadout-offensive"
                        label="Наступательные стратагемы"
                        checked={enabledKeys.includes('loadout-offensive')}
                        onChange={() => toggleKey('loadout-offensive')}
                      />
                      <FilterCheckbox
                        id="loadout-defensive"
                        label="Оборонительные стратагемы"
                        checked={enabledKeys.includes('loadout-defensive')}
                        onChange={() => toggleKey('loadout-defensive')}
                      />
                      <FilterCheckbox
                        id="loadout-booster"
                        label="Миссионный бустер"
                        checked={enabledKeys.includes('loadout-booster')}
                        onChange={() => toggleKey('loadout-booster')}
                      />
                    </div>
                  </div>

                  {/* WARBONDS CONTROL GROUP */}
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-mono font-bold uppercase text-neutral-400 tracking-wider">
                        2. АКТИВНЫЕ ЗАСЛУГ И НАБОРЫ:
                      </h4>
                      <div className="flex gap-2 text-[10px] font-mono">
                        <button 
                          onClick={() => setAllWarbonds(true)}
                          className="text-[#FFE000] hover:underline cursor-pointer"
                        >
                          ВСЕ
                        </button>
                        <span className="text-neutral-700">/</span>
                        <button 
                          onClick={() => setAllWarbonds(false)}
                          className="text-neutral-500 hover:underline cursor-pointer"
                        >
                          СБРОСИИЬ
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {WARBONDS.map(w => (
                        <FilterCheckbox
                          key={w.id}
                          id={w.id}
                          label={w.nameRu}
                          subLabel={w.nameEn}
                          checked={enabledKeys.includes(w.id)}
                          onChange={() => toggleKey(w.id)}
                        />
                      ))}
                    </div>
                  </div>

                  {/* RULES / CONSTRAINTS */}
                  <div>
                    <h4 className="text-xs font-mono font-bold uppercase text-neutral-400 tracking-wider mb-3">
                      3. ОГРАНИЧЕНИЯ И ПРАВИЛА ПОДБОРА:
                    </h4>

                    <div className="space-y-2.5">
                      <FilterCheckbox
                        id="singlesupport"
                        label="Не более 1 Оружия поддержки"
                        checked={enabledKeys.includes('singlesupport')}
                        onChange={() => toggleKey('singlesupport')}
                        isRule={true}
                      />
                      <FilterCheckbox
                        id="singlebackpack"
                        label="Не более 1 Рюкзака"
                        checked={enabledKeys.includes('singlebackpack')}
                        onChange={() => toggleKey('singlebackpack')}
                        isRule={true}
                      />
                    </div>
                  </div>

                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="max-w-7xl mx-auto px-4 mt-16 text-center text-xs text-neutral-600 font-mono space-y-2 border-t border-neutral-900 pt-8">
        <p className="uppercase tracking-widest">
          РАЗРАБОТАНО ДЛЯ ДЕМОКРАТИЧЕСКИХ ВОЙСК СУПЕР-ЗЕМЛИ. 2026.
        </p>
        <p>
          Снаряжение полностью синхронизировано с обновлениями 2026 года, включая "Стражи истины", "Химические агенты", "Пламя свободы" и др.
        </p>
        <p className="text-[10px] text-neutral-700">
          Helldivers 2 is a registered trademark of Sony Interactive Entertainment LLC. This site is a fan-made, non-commercial Russian localized loadout utility.
        </p>
      </footer>
    </div>
  );
}

// ----------------------------------------------------------------------------
// LOADOUT CARD COMPONENT
// ----------------------------------------------------------------------------
interface LoadoutCardProps {
  key?: any;
  categoryName: string;
  item: LoadoutItem | null;
  icon: ReactNode;
  isRolling: boolean;
  isStratagem?: boolean;
  locked?: boolean;
  onToggleLock?: () => void;
  onReroll?: () => void;
}

function LoadoutCard({ 
  categoryName, 
  item, 
  icon, 
  isRolling, 
  isStratagem = false,
  locked = false,
  onToggleLock,
  onReroll
}: LoadoutCardProps) {
  
  const getWarbondName = (id: string) => {
    const w = WARBONDS.find(wb => wb.id === id);
    return w ? w.nameRu : 'Мобилизация!';
  };

  // Determine color theme based on permit / category
  let theme = {
    topBar: 'bg-[#FFE000]',
    border: 'border-neutral-800/80 group-hover:border-[#FFE000]/60',
    textAccent: 'text-[#FFE000]',
    bgGlow: 'hover:shadow-[0_0_20px_rgba(255,224,0,0.08)]',
    badge: 'bg-neutral-900 text-[#FFE000] border-[#FFE000]/20',
    permitText: 'EQUIPMENT'
  };

  if (item) {
    if (item.category === 'offensive') {
      theme = {
        topBar: 'bg-red-500',
        border: 'border-neutral-800/80 group-hover:border-red-500/60',
        textAccent: 'text-red-400',
        bgGlow: 'hover:shadow-[0_0_25px_rgba(239,68,68,0.18)] bg-red-950/5',
        badge: 'bg-red-500/10 text-red-400 border-red-500/20',
        permitText: 'OFFENSIVE PERMIT'
      };
    } else if (item.category === 'support' || item.category === 'backpack') {
      theme = {
        topBar: 'bg-cyan-500',
        border: 'border-neutral-800/80 group-hover:border-cyan-500/60',
        textAccent: 'text-cyan-400',
        bgGlow: 'hover:shadow-[0_0_25px_rgba(6,182,212,0.18)] bg-cyan-950/5',
        badge: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
        permitText: 'SUPPLY PERMIT'
      };
    } else if (item.category === 'defensive') {
      theme = {
        topBar: 'bg-green-500',
        border: 'border-neutral-800/80 group-hover:border-green-500/60',
        textAccent: 'text-green-400',
        bgGlow: 'hover:shadow-[0_0_25px_rgba(34,197,94,0.18)] bg-green-950/5',
        badge: 'bg-green-500/10 text-green-400 border-green-500/20',
        permitText: 'DEFENSIVE PERMIT'
      };
    }
  }

  // Determine category icon for placeholder representation
  let categoryIcon = <Crosshair className={`w-6 h-6 ${theme.textAccent}`} />;
  if (item) {
    switch (item.category) {
      case 'primary':
        categoryIcon = <Crosshair className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'secondary':
        categoryIcon = <Target className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'throwable':
        categoryIcon = <Bomb className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'support':
        categoryIcon = <Zap className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'backpack':
        categoryIcon = <Shield className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'offensive':
        categoryIcon = <Flame className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'defensive':
        categoryIcon = <Cpu className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'armor':
        categoryIcon = <Shield className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'helmet':
        categoryIcon = <Cpu className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'cape':
        categoryIcon = <Compass className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
      case 'booster':
        categoryIcon = <Flame className={`w-6 h-6 ${theme.textAccent}`} />;
        break;
    }
  } else {
    if (categoryName.includes('ОСНОВНОЕ')) {
      categoryIcon = <Crosshair className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('ВСП')) {
      categoryIcon = <Target className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('ГРАНАТА')) {
      categoryIcon = <Bomb className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('СТРАТАГЕМА')) {
      categoryIcon = <Zap className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('БРОНИ')) {
      categoryIcon = <Shield className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('ШЛЕМ')) {
      categoryIcon = <Cpu className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('ПЛАЩ')) {
      categoryIcon = <Compass className="w-6 h-6 text-neutral-600" />;
    } else if (categoryName.includes('БУСТЕР')) {
      categoryIcon = <Flame className="w-6 h-6 text-neutral-600" />;
    }
  }

  const renderItemImage = () => {
    if (item && item.imageUrl) {
      return (
        <div className="relative w-full h-[120px] flex items-center justify-center bg-black/40 border border-neutral-900 rounded p-2 overflow-hidden group-hover:bg-black/65 transition-colors">
          {/* Subtle grid background */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#3741510f_1px,transparent_1px),linear-gradient(to_bottom,#3741510f_1px,transparent_1px)] bg-[size:10px_10px]" />
          <img 
            src={item.imageUrl} 
            alt={item.nameRu} 
            className="h-full max-h-[105px] w-auto object-contain mx-auto transition-all duration-300 group-hover:scale-105 drop-shadow-[0_4px_12px_rgba(0,0,0,0.7)]" 
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        </div>
      );
    }

    // Default High-Tech Tactical HUD Fallback Placeholder
    return (
      <div className="relative w-full h-[120px] flex flex-col items-center justify-center bg-neutral-950/60 border border-neutral-900/60 rounded p-3 overflow-hidden group-hover:border-neutral-800 transition-colors">
        {/* Tech Grid */}
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#ffffff03_1px,transparent_1px),linear-gradient(to_bottom,#ffffff03_1px,transparent_1px)] bg-[size:8px_8px]" />
        <div className="absolute top-1 left-1 w-2 h-2 border-t border-l border-neutral-800" />
        <div className="absolute top-1 right-1 w-2 h-2 border-t border-r border-neutral-800" />
        <div className="absolute bottom-1 left-1 w-2 h-2 border-b border-l border-neutral-800" />
        <div className="absolute bottom-1 right-1 w-2 h-2 border-b border-r border-neutral-800" />
        
        {/* Floating Abstract Reticle */}
        <div className={`p-4 rounded-full bg-black/35 border border-dashed ${locked ? 'border-neutral-800 text-neutral-600' : theme.border.split(' ')[0]} flex items-center justify-center transition-all duration-300 group-hover:scale-105`}>
          {categoryIcon}
        </div>
        
        <div className="text-[7px] font-mono text-neutral-600 mt-2 tracking-widest uppercase">
          {item ? `ID: ${item.id.substring(0, 10).toUpperCase()}` : 'AWAITING DISPATCH'}
        </div>
      </div>
    );
  };

  return (
    <motion.div
      key={item?.id || 'empty'}
      initial={{ opacity: 0, scale: 0.97, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: -6 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className={`relative group bg-[#0e1014] border ${theme.border} ${
        locked 
          ? 'opacity-65 border-neutral-800/40' 
          : `${theme.bgGlow} transition-all`
      } p-4 flex flex-col justify-between min-h-[300px] transition-all relative`}
    >
      
      {/* COLOR-CODED SOLID CARD TOP INDICATOR BAR */}
      <div className={`absolute top-0 left-0 right-0 h-[3px] ${locked ? 'bg-neutral-800' : theme.topBar}`} />

      {/* CARD HEADER */}
      <div className="flex items-center justify-between text-[10px] font-mono font-bold tracking-wider text-neutral-400 mb-2">
        <div className="flex items-center gap-1.5 truncate mr-1">
          <span className={locked ? 'text-neutral-500' : theme.textAccent}>{icon}</span>
          <span className="truncate">{categoryName}</span>
        </div>
        
        {/* LOCK & REROLL TOGGLE */}
        <div className="flex items-center gap-1.5 shrink-0">
          {onReroll && !locked && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onReroll();
              }}
              className="text-neutral-500 hover:text-[#FFE000] p-1 rounded transition-all cursor-pointer group/reroll"
              title="Перегенерировать этот слот"
            >
              <RefreshCw className="w-3.5 h-3.5 text-neutral-400 group-hover/reroll:text-[#FFE000] transition-transform duration-300 group-hover/reroll:rotate-180" />
            </button>
          )}
          {onToggleLock && (
            <button 
              onClick={(e) => {
                e.stopPropagation();
                onToggleLock();
              }}
              className="text-neutral-500 hover:text-[#FFE000] p-1 rounded transition-colors cursor-pointer"
              title={locked ? "Разблокировать для рандома" : "Заблокировать значение"}
            >
              {locked ? <Lock className="w-3.5 h-3.5 text-neutral-500" /> : <Unlock className="w-3.5 h-3.5 text-[#FFE000]" />}
            </button>
          )}
        </div>
      </div>

      {/* PERMIT / STAT STICKER BADGE */}
      {item && (
        <div className="flex justify-start mb-2">
          <span className={`text-[8px] font-mono font-extrabold px-1.5 py-0.5 rounded border uppercase tracking-wider ${theme.badge}`}>
            {theme.permitText}
          </span>
        </div>
      )}

      {/* CARD CONTENT (IMAGE CONTAINER) */}
      <div className="my-1.5 flex-1 flex flex-col justify-center">
        {renderItemImage()}
        {isStratagem && item?.code && (
          <div className="mt-2 flex items-center justify-center gap-1" title="Код вызова стратагемы">
            {item.code.split('').map((arrow, i) => (
              <span
                key={i}
                className="w-5 h-5 flex items-center justify-center bg-neutral-900/90 border border-neutral-700/80 text-[#FFE000] font-mono text-[11px] font-bold leading-none"
              >
                {arrow}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* CARD BODY (TEXT DESCRIPTION Below Image) */}
      <div className="flex flex-col justify-end mt-2 mb-1.5 h-[65px]">
        {item ? (
          <motion.div
            key={item.id}
            animate={isRolling ? { scale: [1, 1.03, 1] } : { scale: 1 }}
            transition={{ duration: 0.1 }}
            className="space-y-0.5"
          >
            <h2 className="text-sm font-extrabold uppercase leading-tight text-white font-display line-clamp-2 tracking-wide group-hover:text-[#FFE000] transition-colors">
              {item.nameRu}
            </h2>
            <div className="text-[9px] font-mono text-neutral-500 uppercase tracking-widest line-clamp-1">
              {item.typeRu || 'Снаряжение'}
            </div>
            <div className="text-[9px] font-mono text-neutral-600 italic leading-none line-clamp-1">
              {item.nameEn}
            </div>
          </motion.div>
        ) : (
          <div className="text-neutral-600 font-mono text-xs uppercase tracking-widest text-center py-2">
            Пусто
          </div>
        )}
      </div>

      {/* CARD FOOTER */}
      <div className="border-t border-neutral-900 pt-2 flex items-center justify-between text-[9px] font-mono">
        {item ? (
          <>
            <span className="text-[#FFE000] font-bold uppercase truncate max-w-[150px]">
              [ {getWarbondName(item.warbond)} ]
            </span>
            <span className="text-neutral-600 text-[8px] uppercase">
              HD2
            </span>
          </>
        ) : (
          <span className="text-neutral-600">[ ОЖИДАНИЕ ]</span>
        )}
      </div>

    </motion.div>
  );
}

// ----------------------------------------------------------------------------
// FILTER CHECKBOX COMPONENT
// ----------------------------------------------------------------------------
interface FilterCheckboxProps {
  key?: any;
  id: string;
  label: string;
  subLabel?: string;
  checked: boolean;
  onChange: () => void;
  isRule?: boolean;
}

function FilterCheckbox({ id, label, subLabel, checked, onChange, isRule = false }: FilterCheckboxProps) {
  return (
    <label 
      className={`flex items-start gap-3 p-2 border transition-all cursor-pointer select-none group ${
        checked 
          ? isRule 
            ? 'bg-blue-950/10 border-blue-900 text-blue-300' 
            : 'bg-[#FFE000]/5 border-[#FFE000]/40 text-white'
          : 'bg-neutral-900/40 border-neutral-800 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200'
      }`}
    >
      <input
        type="checkbox"
        id={id}
        checked={checked}
        onChange={onChange}
        className="sr-only"
      />
      
      {/* CUSTOM HELLDIVERS CHECKBOX BOX */}
      <div className={`mt-0.5 w-4 h-4 flex items-center justify-center border transition-all ${
        checked 
          ? isRule 
            ? 'border-blue-400 bg-blue-500 text-black' 
            : 'border-[#FFE000] bg-[#FFE000] text-black'
          : 'border-neutral-700 bg-transparent group-hover:border-neutral-500'
      }`}>
        {checked && <Check className="w-3.5 h-3.5 stroke-[3px]" />}
      </div>

      <div className="flex-1 min-w-0">
        <div className={`text-xs font-bold leading-none uppercase tracking-wide transition-colors ${
          checked ? (isRule ? 'text-blue-200' : 'text-[#FFE000]') : 'text-neutral-400 group-hover:text-neutral-200'
        }`}>
          {label}
        </div>
        {subLabel && (
          <div className="text-[9px] font-mono text-neutral-500 mt-0.5 uppercase tracking-wider">
            {subLabel}
          </div>
        )}
      </div>
    </label>
  );
}
