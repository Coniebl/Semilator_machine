"use client";
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, useRef, Suspense } from 'react';
import Image from 'next/image';
import { supabase } from '@/lib/supabase';
import { useTouchScroll } from '@/lib/useTouchScroll';

const CustomFish = ({ animDelay, opacity }: { animDelay: string, opacity: number }) => (
  <div 
    className={`-mx-1 transition-opacity duration-300 ${opacity === 1 ? 'animate-bounce' : ''}`}
    style={{ opacity, animationDelay: animDelay }}
  >
    <svg width="40" height="28" viewBox="0 0 100 100">
      <path d="M 20 50 L 5 25 L 15 50 L 5 75 Z" fill="#1A365D" />
      <path d="M 35 30 L 45 5 L 55 25 Z" fill="#1A365D" />
      <path d="M 40 70 L 45 90 L 55 75 L 60 85 L 65 70 Z" fill="#1A365D" />
      <path d="M 15 50 C 15 80, 85 80, 95 50 C 85 20, 15 20, 15 50 Z" fill="#1A365D" />
      <circle cx="80" cy="45" r="5" fill="#FFFFFF" />
      <circle cx="82" cy="45" r="2" fill="#1A365D" />
      <path d="M 70 35 C 75 45, 75 55, 70 65" stroke="#FFFFFF" strokeWidth="3" fill="none" />
      <path d="M 45 50 C 55 55, 60 65, 50 65 C 55 60, 50 55, 45 50 Z" fill="#FFFFFF" />
      <path d="M 25 65 L 35 75 L 30 65 Z" fill="#FFFFFF" />
    </svg>
  </div>
);

const FishAnimation = ({ isRunning }: { isRunning: boolean }) => {
  const op = isRunning ? 1 : 0.4;
  return (
    <div className="flex flex-row mx-2 py-1 items-center h-8">
      <CustomFish animDelay="0ms" opacity={op} />
      <CustomFish animDelay="150ms" opacity={op} />
      <CustomFish animDelay="300ms" opacity={op} />
    </div>
  );
};

const ProfileAvatar = ({ imageUrl, className = "" }: { imageUrl?: string, className?: string }) => {
  return (
    <div className={`w-10 h-10 rounded-full bg-[#9a9794] border border-white flex justify-center items-center overflow-hidden flex-shrink-0 ${className}`}>
      {imageUrl ? (
        <img src={imageUrl} alt="Profile" className="w-full h-full object-cover" />
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      )}
    </div>
  );
};

const SwipeableHistoryItem = ({
  item,
  index,
  totalLength,
  isOpen,
  onOpen,
  onClose,
  onDelete,
}: {
  item: any;
  index: number;
  totalLength: number;
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  onDelete: (id: string) => void;
}) => {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const directionRef = useRef<'horizontal' | 'vertical' | null>(null);

  const BUTTON_WIDTH = 80;

  const handleStart = (clientX: number, clientY: number) => {
    startXRef.current = clientX;
    startYRef.current = clientY;
    isDraggingRef.current = true;
    directionRef.current = null;
  };

  const handleMove = (clientX: number, clientY: number) => {
    if (!isDraggingRef.current || startXRef.current === null || startYRef.current === null) return;
    const diffX = clientX - startXRef.current;
    const diffY = clientY - startYRef.current;

    if (directionRef.current === null) {
      if (Math.abs(diffX) > 6 || Math.abs(diffY) > 6) {
        if (Math.abs(diffX) > Math.abs(diffY)) {
          directionRef.current = 'horizontal';
        } else {
          directionRef.current = 'vertical';
        }
      }
    }

    if (directionRef.current === 'vertical') return;

    if (directionRef.current === 'horizontal') {
      const baseOffset = isOpen ? -BUTTON_WIDTH : 0;
      let newOffset = baseOffset + diffX;
      if (newOffset > 0) newOffset = 0;
      if (newOffset < -BUTTON_WIDTH) {
        newOffset = -BUTTON_WIDTH + (newOffset + BUTTON_WIDTH) * 0.2;
      }
      setDragOffset(newOffset);
    }
  };

  const handleEnd = () => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    startXRef.current = null;
    startYRef.current = null;

    if (directionRef.current === 'horizontal' && dragOffset !== null) {
      if (dragOffset < -BUTTON_WIDTH / 2) {
        onOpen();
      } else {
        onClose();
      }
    }
    directionRef.current = null;
    setDragOffset(null);
  };

  const translateX = dragOffset !== null ? dragOffset : (isOpen ? -BUTTON_WIDTH : 0);

  return (
    <div className="relative mb-2 overflow-hidden rounded-lg bg-[#BA2A23] select-none">
      {/* Background Revealed Delete Action */}
      <button
        onClick={() => onDelete(item.id)}
        className="absolute right-0 top-0 bottom-0 w-20 bg-[#BA2A23] hover:bg-[#9a211a] active:bg-[#7a1812] text-white font-bold flex flex-col items-center justify-center text-xs gap-1 transition-colors"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
        <span>Delete</span>
      </button>

      {/* Foreground Sliding Entry Card */}
      <div
        style={{
          transform: `translateX(${translateX}px)`,
          transition: dragOffset !== null ? "none" : "transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1)",
          touchAction: "pan-y",
        }}
        onTouchStart={(e) => handleStart(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchMove={(e) => handleMove(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchEnd={handleEnd}
        onTouchCancel={handleEnd}
        onMouseDown={(e) => handleStart(e.clientX, e.clientY)}
        onMouseMove={(e) => {
          if (isDraggingRef.current) handleMove(e.clientX, e.clientY);
        }}
        onMouseUp={handleEnd}
        onMouseLeave={() => {
          if (isDraggingRef.current) handleEnd();
        }}
        onClick={() => {
          if (isOpen && dragOffset === null) {
            onClose();
          }
        }}
        className="relative flex flex-row bg-[#E8E8E8] items-center py-1.5 cursor-grab active:cursor-grabbing"
      >
        <div className="bg-[#BA2A23] w-6 h-6 rounded-full flex items-center justify-center m-2 shrink-0">
          <span className="font-bold text-white text-xs">{totalLength - index}</span>
        </div>
        <div className="flex-1 px-2">
          <div className="flex flex-row justify-around mb-0.5">
            <span className="font-bold text-xs text-gray-600">TO</span>
            <span className="font-bold text-xs text-gray-600">COUNT</span>
            <span className="font-bold text-xs text-gray-600">AMOUNT</span>
          </div>
          <div className="flex flex-row justify-around items-center">
            <span className="font-bold text-xl text-[#0088ff]">{item.buyerName || 'Buyer'}</span>
            <span className="font-bold text-xl text-[#1eb81e]">{item.count}</span>
            <span className="font-bold text-xl text-[#b8ab17]">₱ {parseFloat(item.amount || 0).toFixed(2)}</span>
          </div>
          <div className="font-bold text-center text-xs text-[#666666] mt-1">
            {item.date}
          </div>
        </div>
      </div>
    </div>
  );
};

function DashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sellerId = searchParams.get('sellerId');
  const buyerId = searchParams.get('buyerId');
  
  const [sellerName, setSellerName] = useState('Seller');
  const [buyerName, setBuyerName] = useState('Buyer');
  const [sellerPic, setSellerPic] = useState<string | null>(null);
  const [buyerPic, setBuyerPic] = useState<string | null>(null);
  const [swipedItemId, setSwipedItemId] = useState<string | null>(null);
  const historyScrollRef = useTouchScroll<HTMLDivElement>();

  useEffect(() => {
    const fetchProfiles = async () => {
      if (sellerId) {
        const { data } = await supabase.from('profiles').select('name, username, avatar_url').eq('id', sellerId).maybeSingle();
        if (data) {
          const fullName = data.name || data.username || 'Seller';
          setSellerName(fullName.split(' ')[0]);
          if (data.avatar_url) setSellerPic(data.avatar_url);
        }
      }
      if (buyerId) {
         const { data } = await supabase.from('profiles').select('name, username, avatar_url').eq('id', buyerId).maybeSingle();
         if (data) {
           const fullName = data.name || data.username || 'Buyer';
           setBuyerName(fullName.split(' ')[0]);
           if (data.avatar_url) setBuyerPic(data.avatar_url);
         }
      }
    };
    fetchProfiles();
  }, [sellerId, buyerId]);

  const [timeStr, setTimeStr] = useState('');
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const yyyy = now.getFullYear();
      const HH = String(now.getHours()).padStart(2, '0');
      const min = String(now.getMinutes()).padStart(2, '0');
      setTimeStr(`${mm}/${dd}/${yyyy} ${HH}:${min}`);
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  const [targetStr, setTargetStr] = useState('');
  const target = parseInt(targetStr) || 0;
  const [priceStr, setPriceStr] = useState('');
  const pricePerPiece = parseFloat(priceStr) || 0;
  const [counted, setCounted] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isStoppedEarly, setIsStoppedEarly] = useState(false);
  const total = counted * pricePerPiece;

  const [fishName, setFishName] = useState('Fingerlings');
  const [fishImage, setFishImage] = useState<string | null>(null);

  const [verification, setVerification] = useState({ vision: 0, sensor3: 0, thermal: 0, final: 0, show: false });
  const [history, setHistory] = useState<any[]>([]);

  // Real-time Hardware & Gate Visualizer State
  const [showGates, setShowGates] = useState(false);
  const [gates, setGates] = useState<number[]>([1, 1]); // 0 = Closed (Buyer), 1 = Open (Seller Return)
  const [inFlight, setInFlight] = useState<number[]>([0, 0]);
  const [hardwareMode, setHardwareMode] = useState<'hardware' | 'simulated'>('simulated');
  const eventSourceRef = useRef<EventSource | null>(null);
  const fallbackIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const completedRef = useRef(false);

  // Listen for realtime setup from the mobile app
  useEffect(() => {
    if (!sellerId) return;
    const channel = supabase.channel(`machine_setup_${sellerId}`)
      .on('broadcast', { event: 'setup' }, (payload) => {
        const { fishName: newFishName, target: newTarget, price: newPrice, fishImage: newFishImage } = payload.payload;
        if (newFishName) setFishName(newFishName);
        if (newTarget) setTargetStr(String(newTarget));
        if (newPrice) setPriceStr(String(newPrice));
        if (newFishImage) setFishImage(newFishImage);
        
        setCounted(0);
        setIsStoppedEarly(false);
        setVerification({ vision: 0, sensor3: 0, thermal: 0, final: 0, show: false });
      })
      .on('broadcast', { event: 'session_ended' }, async () => {
        // Buyer or Seller decided not to buy more, clean up any remaining pairing session and return to splash
        if (sellerId) {
          await supabase.from('pairing_sessions').delete().eq('seller_id', sellerId);
        }
        router.replace('/');
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [sellerId]);

  useEffect(() => {
    const fetchHistory = async () => {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      
      const { data } = await supabase
        .from('transactions')
        .select('*')
        .gte('created_at', startOfToday.toISOString())
        .order('created_at', { ascending: false });
      
      if (data) {
        // Explicitly filter out the old dummy simulation UUIDs
        const realData = data.filter(t => 
          t.buyer_id !== 'f1296eb7-7af1-47de-9d2e-3c836f645b80' && 
          t.seller_id !== 'd6732e21-e322-438d-8c4b-3a5afe249e22'
        );

        const userIds = [...new Set(realData.map(t => t.buyer_id).filter(Boolean))];
        let profilesMap: Record<string, string> = {};
        if (userIds.length > 0) {
          const { data: profiles } = await supabase.from('profiles').select('id, name, username').in('id', userIds);
          if (profiles) {
            profiles.forEach(p => { 
              const fullName = p.name || p.username || 'Buyer';
              profilesMap[p.id] = fullName.split(' ')[0]; 
            });
          }
        }

        const mapped = realData.map(item => {
          const d = new Date(item.created_at);
          const mm = String(d.getMonth() + 1).padStart(2, '0');
          const dd = String(d.getDate()).padStart(2, '0');
          const yyyy = d.getFullYear();
          const HH = String(d.getHours()).padStart(2, '0');
          const min = String(d.getMinutes()).padStart(2, '0');
          
          let itemBuyerName = 'Buyer';
          if (item.buyer_id) {
            itemBuyerName = profilesMap[item.buyer_id] || 'Buyer';
          }

          return {
            id: item.id,
            count: item.quantity,
            amount: item.total_price,
            date: `${mm}/${dd}/${yyyy} ${HH}:${min}`,
            buyerName: itemBuyerName
          };
        });

        setHistory(mapped);
      } else {
        setHistory([]);
      }
    };
    fetchHistory();
  }, []);

  const recordCompletedTransaction = (finalVerified: number) => {
    if (completedRef.current) return;
    completedRef.current = true;
    setIsRunning(false);

    const finalTotal = finalVerified * pricePerPiece;
    const validBuyerId = (buyerId && String(buyerId).length === 36) ? buyerId : null;
    const validSellerId = (sellerId && String(sellerId).length === 36) ? sellerId : null;

    if (validSellerId) {
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const yyyy = now.getFullYear();
      const HH = String(now.getHours()).padStart(2, '0');
      const min = String(now.getMinutes()).padStart(2, '0');
      const dateStr = `${mm}/${dd}/${yyyy} ${HH}:${min}`;

      const newTransaction = {
        id: 'temp-' + Date.now(),
        count: finalVerified,
        amount: finalTotal,
        date: dateStr,
        rawDate: now.toISOString(),
        buyerName: buyerName
      };

      setHistory(h => [newTransaction, ...h]);

      supabase.from('transactions').insert({
        buyer_id: validBuyerId,
        seller_id: validSellerId,
        quantity: finalVerified,
        total_price: finalTotal,
        fish_name: fishName,
        fish_image: fishImage
      }).select('id').single().then(({ data, error }) => {
        if (error && error.code === 'PGRST204') {
          supabase.from('transactions').insert({
            buyer_id: validBuyerId,
            seller_id: validSellerId,
            quantity: finalVerified,
            total_price: finalTotal
          }).select('id').single().then(({ data: fallbackData }) => {
            if (fallbackData) {
              setHistory(prev => prev.map(item => item.id === newTransaction.id ? { ...item, id: fallbackData.id } : item));
            }
          });
        } else if (data) {
          setHistory(prev => prev.map(item => item.id === newTransaction.id ? { ...item, id: data.id } : item));
        }
      });

      supabase.channel(`machine_setup_${validSellerId}`).send({
        type: 'broadcast',
        event: 'finished',
        payload: {}
      });
    }
  };

  useEffect(() => {
    if (!isRunning) {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      return;
    }

    completedRef.current = false;

    // 1. Send start command to Python hardware counting daemon
    fetch('/api/counting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', target }),
    }).catch(console.error);

    let es: EventSource | null = null;

    try {
      es = new EventSource('http://127.0.0.1:5000/counting/stream');
      eventSourceRef.current = es;

      const handleUpdate = (data: any) => {
        if (!data) return;
        setVerification({
          vision: data.vision ?? 0,
          sensor3: data.tof ?? 0,
          thermal: data.ir ?? 0,
          final: data.final ?? 0,
          show: true,
        });
        setCounted(data.final ?? 0);
        if (Array.isArray(data.gates)) setGates(data.gates);
        if (Array.isArray(data.in_flight)) setInFlight(data.in_flight);
        if (data.mode) setHardwareMode(data.mode);

        if (data.final >= target && target > 0) {
          if (es) es.close();
          recordCompletedTransaction(data.final);
        }
      };

      es.addEventListener('count_update', (e) => {
        try { handleUpdate(JSON.parse(e.data)); } catch {}
      });

      es.addEventListener('completed', (e) => {
        try {
          const data = JSON.parse(e.data);
          handleUpdate(data);
          recordCompletedTransaction(data.final || target);
        } catch {
          recordCompletedTransaction(target);
        }
      });

      es.addEventListener('init', (e) => {
        try { handleUpdate(JSON.parse(e.data)); } catch {}
      });

      es.onmessage = (e) => {
        try { handleUpdate(JSON.parse(e.data)); } catch {}
      };

      es.onerror = () => {
        // Fallback: If hardware service is starting or unreachable, execute resilient client simulation
        if (es) {
          es.close();
          eventSourceRef.current = null;
        }

        if (!fallbackIntervalRef.current && !completedRef.current) {
          let currFinal = 0;
          let currV = 0;
          let currTof = 0;
          let currIr = 0;

          setVerification(v => {
            currFinal = v.final;
            currV = v.vision;
            currTof = v.sensor3;
            currIr = v.thermal;
            return { ...v, show: true };
          });

          fallbackIntervalRef.current = setInterval(() => {
            if (completedRef.current) {
              if (fallbackIntervalRef.current) {
                clearInterval(fallbackIntervalRef.current);
                fallbackIntervalRef.current = null;
              }
              return;
            }

            currV += 1;
            setTimeout(() => { currTof += 1; }, 70);
            setTimeout(() => { currIr += 1; }, 140);

            currFinal += 1;
            setCounted(currFinal);
            setVerification({
              vision: currV,
              sensor3: currTof,
              thermal: currIr,
              final: currFinal,
              show: true,
            });

            // Simulate trough lane activity
            const simulatedLanes = [0, 0];
            simulatedLanes[Math.floor(Math.random() * 2)] = 1;
            setInFlight(simulatedLanes);
            setGates(currFinal >= target ? [1, 1] : [0, 0]);

            if (currFinal >= target) {
              if (fallbackIntervalRef.current) {
                clearInterval(fallbackIntervalRef.current);
                fallbackIntervalRef.current = null;
              }
              recordCompletedTransaction(target);
            }
          }, 320);
        }
      };
    } catch {
      // In case EventSource constructor throws in non-browser context
    }

    return () => {
      if (es) es.close();
      if (fallbackIntervalRef.current) {
        clearInterval(fallbackIntervalRef.current);
        fallbackIntervalRef.current = null;
      }
    };
  }, [isRunning, target, pricePerPiece, buyerId, sellerId, buyerName, fishName, fishImage]);

  const handleNewTransaction = () => {
    if (!isRunning && target > 0) {
      setCounted(0);
      setIsStoppedEarly(false);
      setVerification({ vision: 0, sensor3: 0, thermal: 0, final: 0, show: true });
      setIsRunning(true);
    }
  };

  const handleEmergencyStop = () => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (fallbackIntervalRef.current) {
      clearInterval(fallbackIntervalRef.current);
      fallbackIntervalRef.current = null;
    }
    fetch('/api/counting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    }).catch(console.error);

    setIsRunning(false);
    setGates([1, 1]);
    setInFlight([0, 0]);
    setIsStoppedEarly(true);

    // Notify the connected phone immediately that an emergency stop was initiated
    if (sellerId) {
      supabase.channel(`machine_setup_${sellerId}`).send({
        type: 'broadcast',
        event: 'emergency_stop',
        payload: { counted },
      });
    }
  };

  const handleSavePartial = () => {
    if (counted <= 0) return;
    setIsStoppedEarly(false);
    recordCompletedTransaction(counted);
  };

  const handleDiscardPartial = () => {
    setIsStoppedEarly(false);
    setCounted(0);
    setVerification({ vision: 0, sensor3: 0, thermal: 0, final: 0, show: false });
    setGates([1, 1]);
    setInFlight([0, 0]);
  };

  const handleClear = () => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (fallbackIntervalRef.current) {
      clearInterval(fallbackIntervalRef.current);
      fallbackIntervalRef.current = null;
    }
    fetch('/api/counting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    }).catch(console.error);

    setCounted(0);
    setVerification({ vision: 0, sensor3: 0, thermal: 0, final: 0, show: false });
    setIsRunning(false);
    setIsStoppedEarly(false);
    setTargetStr('');
    setPriceStr('');
    setGates([1, 1]);
    setInFlight([0, 0]);
  };

  const handleDone = async () => {
    if (isRunning) {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (fallbackIntervalRef.current) {
        clearInterval(fallbackIntervalRef.current);
        fallbackIntervalRef.current = null;
      }
      fetch('/api/counting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop' }),
      }).catch(console.error);
    }
    if (sellerId) {
      await supabase.from('pairing_sessions').delete().eq('seller_id', sellerId);
    }
    // Return to the landing page for the next customer
    router.replace('/');
  };

  const handleDeleteHistory = async (id: string) => {
    if (id.startsWith('temp-')) {
      setHistory(prev => prev.filter(item => item.id !== id));
    } else {
      await supabase.from('transactions').delete().eq('id', id);
      setHistory(prev => prev.filter(item => item.id !== id));
    }
  };

  return (
    <div className="w-full h-full p-2.5 flex flex-col font-roboto text-black bg-white overflow-hidden">
      {/* Top Header */}
      <div className="flex flex-row justify-between items-center bg-[#D9D9D9] rounded-xl px-4 py-2 mb-2">
        <div className="flex flex-row items-center">
          <ProfileAvatar imageUrl={sellerPic || undefined} className="w-8 h-8" />
          <span className="font-bold text-xl text-black ml-2 mr-3">{sellerName}</span>
          
          <FishAnimation isRunning={isRunning} />
          
          <ProfileAvatar imageUrl={buyerPic || undefined} className="w-8 h-8 ml-3" />
          <span className="font-bold text-xl text-black ml-2">{buyerName}</span>
        </div>
        <div className="flex flex-row items-center gap-2">
          <span className="font-bold text-lg text-black mr-2">{timeStr}</span>
          <button
            onClick={() => router.push("/camera-test")}
            className="bg-[#093c5d] hover:bg-[#0c4e78] py-1.5 px-3 rounded-lg text-white font-bold text-sm transition-colors flex items-center gap-1"
            title="Camera & Dataset Test"
          >
            📷 Test
          </button>
          <button 
            className="bg-[#BA2A23] py-1.5 px-5 rounded-lg text-white font-bold text-base hover:bg-[#9a211a] transition-colors"
            onClick={handleDone}
          >
            DONE
          </button>
        </div>
      </div>

      <div className="flex flex-row flex-1 gap-2.5 overflow-hidden w-full">
        {/* Left Column: LIVE COUNT */}
        <div className="bg-[#8C8885] rounded-xl p-3 flex flex-col w-[42%] shrink-0">
          <h2 className="font-bold text-white text-base mb-1">LIVE COUNT</h2>
          
          <div className="bg-[#E8E8E8] rounded-lg items-center justify-center flex flex-col py-2 mb-1 flex-1 max-h-[140px]">
            <span className="font-bold text-5xl md:text-6xl text-black leading-tight">
              {String(counted).padStart(4, '0')}
            </span>
            <span className="font-bold text-lg text-black mt-0.5">{fishName}</span>
          </div>
          
          <div className="h-[1px] bg-white/60 my-2" />
          
          <div className="flex flex-row justify-between items-center mb-1.5">
            <span className="font-bold text-white text-lg">Target:</span>
            <input 
              className={`font-bold text-white text-lg text-right border border-white rounded px-2 w-24 h-8 ${(isRunning || isStoppedEarly) ? 'bg-[#9a9794] opacity-80 border-transparent' : 'bg-transparent'}`}
              value={targetStr}
              onChange={e => setTargetStr(e.target.value)}
              type="number"
              disabled={isRunning || isStoppedEarly}
              maxLength={5}
              placeholder="0"
            />
          </div>
          <div className="flex flex-row justify-between items-center mb-1.5">
            <span className="font-bold text-white text-lg">Price per piece:</span>
            <input 
              className={`font-bold text-white text-lg text-right border border-white rounded px-2 w-24 h-8 ${(isRunning || isStoppedEarly) ? 'bg-[#9a9794] opacity-80 border-transparent' : 'bg-transparent'}`}
              value={priceStr}
              onChange={e => setPriceStr(e.target.value)}
              type="number"
              disabled={isRunning || isStoppedEarly}
              maxLength={5}
              placeholder="0"
            />
          </div>
          <div className="flex flex-row justify-between items-center mb-1.5">
            <span className="font-bold text-white text-lg">Total:</span>
            <span className="font-bold text-white text-lg">₱ {total.toFixed(2)}</span>
          </div>
          
          <div className="h-[1px] bg-white/60 my-2" />
          
          {isRunning ? (
            <div className="flex flex-row justify-between mt-auto mb-0.5">
              <button
                className="bg-[#DC2626] hover:bg-[#b91c1c] active:scale-95 py-2 rounded-lg flex-1 text-white font-bold text-lg text-center border-2 border-red-300 shadow-lg transition-all"
                onClick={handleEmergencyStop}
              >
                EMERGENCY STOP
              </button>
            </div>
          ) : isStoppedEarly ? (
            <div className="flex flex-col mt-auto mb-0.5 gap-1.5">
              <div className="bg-[#BA2A23]/90 text-white text-xs font-bold text-center py-1 px-2 rounded">
                Stopped early at {counted} / {target}
              </div>
              <div className="flex flex-row justify-between gap-2.5">
                <button
                  className="bg-[#BA2A23] hover:bg-[#9a211a] py-2 rounded-lg flex-1 text-white font-bold text-base text-center transition-colors"
                  onClick={handleDiscardPartial}
                >
                  Discard
                </button>
                <button
                  className={`bg-[#0EA40E] py-2 rounded-lg flex-1 text-white font-bold text-base text-center transition-colors ${counted <= 0 ? 'opacity-50 cursor-not-allowed' : 'hover:bg-[#0b800b]'}`}
                  onClick={handleSavePartial}
                  disabled={counted <= 0}
                >
                  Save Partial ({counted})
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-row justify-between mt-auto mb-0.5 gap-2.5">
              <button 
                className="bg-[#BA2A23] hover:bg-[#9a211a] py-2 rounded-lg flex-1 text-white font-bold text-lg text-center"
                onClick={handleClear}
              >
                Clear
              </button>
              <button 
                className="bg-[#0EA40E] hover:bg-[#0b800b] py-2 rounded-lg flex-1 text-white font-bold text-lg text-center"
                onClick={handleNewTransaction}
              >
                {verification.show ? 'New Transaction' : 'Count'}
              </button>
            </div>
          )}
        </div>

        {/* Right Column: Verification Details + History */}
        <div className="flex flex-col flex-1 gap-2.5 overflow-hidden">
          {/* Verification Details */}
          <div className="bg-[#8C8885] rounded-xl p-3 flex flex-col shrink-0 h-[135px]">
            <div className="flex flex-row justify-between items-center mb-1.5">
              <h2 className="font-bold text-white text-base">COUNTING VERIFICATION DETAILS</h2>
              <button
                onClick={() => setShowGates(!showGates)}
                className="text-xs bg-white/20 hover:bg-white/30 active:bg-white/40 text-white font-bold px-2 py-0.5 rounded transition-colors flex items-center gap-1"
                title="Toggle 2-Trough Gates & Lanes"
              >
                <span>{showGates ? '▲ Hide Gates' : '▼ Show Gates'}</span>
              </button>
            </div>
            <div className="flex flex-row justify-between flex-1 gap-2">
              <div className={`flex-1 h-full bg-[#E8E8E8] border-2 rounded-lg px-1 py-0.5 flex items-center justify-center relative ${verification.show ? (verification.vision === verification.final ? 'border-[#3ce83c]' : 'border-[#e83c3c]') : 'border-transparent'}`}>
                <span className="font-bold text-xs text-black absolute top-1 left-2">Vision</span>
                <span className="font-bold text-3xl text-black mt-3">{verification.show ? verification.vision : '0'}</span>
              </div>
              <div className={`flex-1 h-full bg-[#E8E8E8] border-2 rounded-lg px-1 py-0.5 flex items-center justify-center relative ${verification.show ? (verification.sensor3 === verification.final ? 'border-[#3ce83c]' : 'border-[#e83c3c]') : 'border-transparent'}`}>
                <span className="font-bold text-xs text-black absolute top-1 left-2">ToF</span>
                <span className="font-bold text-3xl text-black mt-3">{verification.show ? verification.sensor3 : '0'}</span>
              </div>
              <div className={`flex-1 h-full bg-[#E8E8E8] border-2 rounded-lg px-1 py-0.5 flex items-center justify-center relative ${verification.show ? (verification.thermal === verification.final ? 'border-[#3ce83c]' : 'border-[#e83c3c]') : 'border-transparent'}`}>
                <span className="font-bold text-xs text-black absolute top-1 left-2">IR</span>
                <span className="font-bold text-3xl text-black mt-3">{verification.show ? verification.thermal : '0'}</span>
              </div>
              <div className={`flex-1 h-full rounded-lg px-1 py-0.5 flex items-center justify-center relative ${verification.show ? 'bg-[#3ce83c]' : 'bg-[#A9A5A2]'}`}>
                <span className="font-bold text-xs text-black absolute top-1 left-2">Final</span>
                <span className="font-bold text-4xl text-black mt-3">{verification.show ? verification.final : '0'}</span>
              </div>
            </div>
          </div>

          {/* Toggleable Trough & Trapdoor Status Bar */}
          {showGates && (
            <div className="bg-[#787471] rounded-xl px-3 py-2 flex flex-col shrink-0 text-white transition-all shadow-inner">
              <div className="flex flex-row justify-between items-center mb-1">
                <span className="text-xs font-bold text-white/90">2 TROUGHS & TRAPDOORS</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-black/30 text-white/90">
                  {hardwareMode === 'hardware' ? '🟢 Arduino Serial' : '🟡 Water-Flow Simulator'}
                </span>
              </div>
              <div className="flex flex-row gap-2">
                {[0, 1].map((idx) => {
                  const isClosedToBuyer = gates[idx] === 0;
                  const inLane = inFlight[idx] || 0;
                  return (
                    <div key={idx} className="flex-1 bg-black/25 rounded-lg p-1.5 flex flex-col items-center">
                      <div className="flex flex-row justify-between w-full text-[11px] font-bold mb-1">
                        <span>Trough {idx + 1}</span>
                        <span className={inLane > 0 ? "text-yellow-300 font-bold animate-pulse" : "text-white/60"}>
                          {inLane > 0 ? `🐟 ${inLane}` : 'idle'}
                        </span>
                      </div>
                      <span className={`text-[11px] font-bold py-0.5 px-1 rounded w-full text-center ${
                        isClosedToBuyer ? 'bg-[#0EA40E] text-white' : 'bg-[#BA2A23] text-white'
                      }`}>
                        {isClosedToBuyer ? 'BUYER (Bridge)' : 'RETURN (Hatch)'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* History Panel */}
          <div className="bg-[#8C8885] rounded-xl p-3 flex flex-col flex-1 overflow-hidden">
            <h2 className="font-bold text-white text-base mb-1.5">DAILY TRANSACTION HISTORY</h2>
            <div ref={historyScrollRef} className="flex-1 overflow-y-auto no-scrollbar touch-scroll pr-1">
              {history.map((item, index) => (
                <SwipeableHistoryItem
                  key={item.id}
                  item={item}
                  index={index}
                  totalLength={history.length}
                  isOpen={swipedItemId === item.id}
                  onOpen={() => setSwipedItemId(item.id)}
                  onClose={() => {
                    if (swipedItemId === item.id) setSwipedItemId(null);
                  }}
                  onDelete={handleDeleteHistory}
                />
              ))}
              <div className="font-bold text-center text-white/80 text-sm mt-3 mb-1">
                Old entries in app
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardScreen() {
  return (
    <Suspense fallback={<div className="w-full h-full bg-white flex items-center justify-center">Loading...</div>}>
      <DashboardContent />
    </Suspense>
  );
}
