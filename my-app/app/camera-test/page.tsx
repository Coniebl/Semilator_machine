"use client";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useTouchScroll } from "@/lib/useTouchScroll";

interface IrSensorStatus {
  trough: number;
  pin: string;
  blocked: boolean;
  recent_trigger: boolean;
  triggers: number;
}

interface TofSensorStatus {
  trough: number;
  channel: number;
  detected: boolean;
  distance_mm: number | null;
  baseline_mm: number;
  recent_trigger: boolean;
  triggers: number;
}

interface SensorDiagnostics {
  connected: boolean;
  port: string | null;
  baud: number;
  has_pyserial: boolean;
  connection_error: string | null;
  available_ports: { device: string; description: string }[];
  last_pong_ms: number | null;
  last_raw_message: string;
  tca_ok: boolean;
  gates: number[];
  gate_cycle_running: boolean;
  ir: IrSensorStatus[];
  tof: TofSensorStatus[];
}

export default function CameraTestPage() {
  const router = useRouter();
  const panelScrollRef = useTouchScroll<HTMLDivElement>();
  const [selectedLabel, setSelectedLabel] = useState("fingerlings");
  const [customLabel, setCustomLabel] = useState("");
  const [shortDuration, setShortDuration] = useState<number>(10);
  const [serviceStatus, setServiceStatus] = useState<"connecting" | "online">("connecting");
  const [cameraMode, setCameraMode] = useState<string>("detecting");
  const [availableCameras, setAvailableCameras] = useState<{ id: string; label: string; type: string }[]>([
    { id: "mock", label: "Simulated (Mock)", type: "mock" },
  ]);
  const [selectedCamera, setSelectedCamera] = useState<string>("mock");
  const [isScanningCameras, setIsScanningCameras] = useState<boolean>(false);
  const [isSwitchingCamera, setIsSwitchingCamera] = useState<boolean>(false);
  const [colorSwap, setColorSwap] = useState<boolean>(true);

  // Sensor Test & Hardware Diagnostics state
  const [showSensorTest, setShowSensorTest] = useState<boolean>(false);
  const [arduinoConnected, setArduinoConnected] = useState<boolean>(false);
  const [sensorDiag, setSensorDiag] = useState<SensorDiagnostics | null>(null);
  const [isSensorBusy, setIsSensorBusy] = useState<boolean>(false);
  const [canScrollUp, setCanScrollUp] = useState<boolean>(false);
  const [canScrollDown, setCanScrollDown] = useState<boolean>(false);

  // Motion freeze & Exposure state
  const [shutterMode, setShutterMode] = useState<"auto" | "fast_500" | "ultra_1000">("auto");
  const [gainLevel, setGainLevel] = useState<number>(2.0);

  // Video Recording state
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingMode, setRecordingMode] = useState<"continuous" | "timed" | null>(null);
  const [recordingDuration, setRecordingDuration] = useState<number>(0);
  const [recordingElapsed, setRecordingElapsed] = useState<number>(0);
  const [recordingRemaining, setRecordingRemaining] = useState<number>(0);

  const [sessionCount, setSessionCount] = useState(0);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<{ text: string; type: "success" | "error" | "info" } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const wasRecordingRef = useRef(false);

  const activeLabel = customLabel.trim()
    ? customLabel.trim().toLowerCase().replace(/\s+/g, "_")
    : selectedLabel;

  const showFeedback = (text: string, type: "success" | "error" | "info" = "info") => {
    setFeedbackMsg({ text, type });
    setTimeout(() => {
      setFeedbackMsg((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  };

  const formatTime = (seconds: number) => {
    const totalSec = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  // Stable MJPEG preview URL
  const streamUrl =
    typeof window !== "undefined"
      ? `http://${window.location.hostname}:5000/video_feed`
      : "http://localhost:5000/video_feed";

  const pingService = async () => {
    try {
      const res = await fetch("/api/camera", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.running) {
          setServiceStatus("online");
          const isRec = Boolean(data.recording_active);

          if (wasRecordingRef.current && !isRec && data.last_saved) {
            showFeedback(`Video saved: ${data.last_saved}`, "success");
          }
          wasRecordingRef.current = isRec;

          setRecordingActive(isRec);
          setRecordingMode(data.recording_mode || null);
          setRecordingDuration(data.recording_duration ?? 0);
          setRecordingElapsed(data.recording_elapsed ?? 0);
          setRecordingRemaining(data.recording_remaining ?? 0);
          setSessionCount(data.total_captured ?? 0);
          if (data.color_swap !== undefined) setColorSwap(data.color_swap);
          if (data.shutter_mode) setShutterMode(data.shutter_mode);
          if (data.gain !== undefined) setGainLevel(data.gain);
          if (data.last_saved) setLastSaved(data.last_saved);
          if (data.mode) setCameraMode(data.mode);
          if (Array.isArray(data.cameras) && data.cameras.length > 0) setAvailableCameras(data.cameras);
          if (data.selected_camera) setSelectedCamera(data.selected_camera);
          if (data.arduino_connected !== undefined) setArduinoConnected(Boolean(data.arduino_connected));
          return true;
        }
      }
    } catch {}
    return false;
  };

  useEffect(() => {
    let cancelled = false;
    let timer: NodeJS.Timeout;

    // Auto-ping camera service once on mount
    fetch("/api/camera", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    }).catch(() => {});

    const poll = async () => {
      if (cancelled) return;
      await pingService();
      if (!cancelled) {
        timer = setTimeout(poll, wasRecordingRef.current ? 500 : 1500);
      }
    };

    poll();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const handleBack = async () => {
    if (recordingActive) {
      await handleStopRecording();
    }
    router.push("/");
  };

  const handleStartContinuous = async () => {
    if (isBusy || recordingActive) return;
    setIsBusy(true);
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "record_start", label: activeLabel, duration: 0 }),
      });
      const data = await res.json();
      if (data.success) {
        wasRecordingRef.current = true;
        setRecordingActive(true);
        setRecordingMode("continuous");
        setRecordingDuration(0);
        setRecordingElapsed(0);
        showFeedback("Recording started — tap Stop whenever you are done!", "info");
      } else {
        showFeedback(data.error || "Failed to start recording", "error");
      }
    } catch {
      showFeedback("Offline recording error", "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartShortVideo = async () => {
    if (isBusy || recordingActive) return;
    setIsBusy(true);
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "record_start", label: activeLabel, duration: shortDuration }),
      });
      const data = await res.json();
      if (data.success) {
        wasRecordingRef.current = true;
        setRecordingActive(true);
        setRecordingMode("timed");
        setRecordingDuration(shortDuration);
        setRecordingElapsed(0);
        setRecordingRemaining(shortDuration);
        showFeedback(`Recording ${shortDuration}s short video clip!`, "info");
      } else {
        showFeedback(data.error || "Failed to start short video", "error");
      }
    } catch {
      showFeedback("Short video command error", "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleStopRecording = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "record_stop" }),
      });
      const data = await res.json();
      wasRecordingRef.current = false;
      setRecordingActive(false);
      setRecordingMode(null);
      if (data.total_captured !== undefined) setSessionCount(data.total_captured);
      if (data.filename) setLastSaved(data.filename);
      showFeedback(
        data.filename
          ? `Video saved (${data.duration_recorded ?? 0}s): ${data.filename}`
          : "Video recording stopped & saved",
        "success"
      );
    } catch {
      showFeedback("Failed to stop recording", "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleColor = async () => {
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "color_toggle" }),
      });
      const data = await res.json();
      if (data.success) {
        setColorSwap(data.color_swap);
        showFeedback(data.color_swap ? "Color Swap ON (BGR / RGB)" : "Color Swap OFF (Native)", "info");
      }
    } catch {
      showFeedback("Color toggle error", "error");
    }
  };

  const handleScanCameras = async () => {
    if (isScanningCameras || recordingActive) return;
    setIsScanningCameras(true);
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan_cameras" }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.cameras)) {
        setAvailableCameras(data.cameras);
        if (data.selected_camera) setSelectedCamera(data.selected_camera);
        if (data.mode) setCameraMode(data.mode);
        const realCount = data.cameras.filter((c: { type: string }) => c.type !== "mock").length;
        showFeedback(
          realCount > 0 ? `Found ${realCount} camera${realCount > 1 ? "s" : ""}` : "No physical cameras detected",
          realCount > 0 ? "success" : "info"
        );
      } else {
        showFeedback(data.error || "Camera scan failed", "error");
      }
    } catch {
      showFeedback("Camera scan error", "error");
    } finally {
      setIsScanningCameras(false);
    }
  };

  const handleSelectCamera = async (cameraId: string) => {
    if (isSwitchingCamera || recordingActive || cameraId === selectedCamera) return;
    setIsSwitchingCamera(true);
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "select_camera", camera_id: cameraId }),
      });
      const data = await res.json();
      if (data.success) {
        setSelectedCamera(data.selected_camera || cameraId);
        if (data.mode) setCameraMode(data.mode);
        if (Array.isArray(data.cameras) && data.cameras.length > 0) setAvailableCameras(data.cameras);
        const picked = availableCameras.find((c) => c.id === cameraId);
        showFeedback(`Switched to ${picked?.label || cameraId}`, "success");
      } else {
        showFeedback(data.error || "Failed to switch camera", "error");
      }
    } catch {
      showFeedback("Camera switch error", "error");
    } finally {
      setIsSwitchingCamera(false);
    }
  };

  const handleSetExposure = async (newShutter: "auto" | "fast_500" | "ultra_1000", newGain: number) => {
    setShutterMode(newShutter);
    setGainLevel(newGain);
    try {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_exposure", shutter_mode: newShutter, gain: newGain }),
      });
      const data = await res.json();
      if (data.success) {
        if (newShutter === "fast_500") showFeedback(`Fast Motion: 1/500s (Gain ${newGain}x)`, "info");
        else if (newShutter === "ultra_1000") showFeedback(`Ultra Freeze: 1/1000s (Gain ${newGain}x)`, "info");
        else showFeedback(`Auto Exposure (AEC/AGC) Active`, "info");
      }
    } catch {
      showFeedback("Exposure control failed", "error");
    }
  };

  const fetchSensorDiagnostics = async (refresh = true) => {
    try {
      const res = await fetch(`/api/sensors${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setSensorDiag(data);
        setArduinoConnected(Boolean(data.connected));
        return data as SensorDiagnostics;
      }
    } catch {}
    return null;
  };

  useEffect(() => {
    if (!showSensorTest) return;
    let cancelled = false;
    let timer: NodeJS.Timeout;

    const pollSensors = async () => {
      if (cancelled) return;
      await fetchSensorDiagnostics(true);
      if (!cancelled) {
        timer = setTimeout(pollSensors, 700);
      }
    };

    pollSensors();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showSensorTest]);

  useEffect(() => {
    const el = panelScrollRef.current;
    if (!el) return;

    el.scrollTop = 0;

    const updateScrollState = () => {
      setCanScrollUp(el.scrollTop > 4);
      setCanScrollDown(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    };

    updateScrollState();
    const rafId = requestAnimationFrame(updateScrollState);
    el.addEventListener("scroll", updateScrollState, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateScrollState);
      resizeObserver.observe(el);
    }

    return () => {
      cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", updateScrollState);
      resizeObserver?.disconnect();
    };
  }, [showSensorTest, panelScrollRef]);

  const scrollPanelBy = (delta: number) => {
    const el = panelScrollRef.current;
    if (!el) return;
    el.scrollBy({ top: delta, behavior: "smooth" });
  };

  const handlePingArduino = async () => {
    if (isSensorBusy) return;
    setIsSensorBusy(true);
    try {
      const res = await fetch("/api/sensors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ping" }),
      });
      const data = await res.json();
      if (data.success && data.pong) {
        showFeedback(`Arduino PONG on ${data.port} (${data.latency_ms} ms)`, "success");
      } else {
        showFeedback(data.error || "Arduino did not respond to PING", "error");
      }
      await fetchSensorDiagnostics(true);
    } catch {
      showFeedback("Failed to ping Arduino", "error");
    } finally {
      setIsSensorBusy(false);
    }
  };

  const handleReconnectArduino = async () => {
    if (isSensorBusy) return;
    setIsSensorBusy(true);
    try {
      const res = await fetch("/api/sensors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconnect" }),
      });
      const data = await res.json();
      setSensorDiag(data);
      setArduinoConnected(Boolean(data.connected));
      if (data.connected) {
        showFeedback(`Connected to Arduino on ${data.port}`, "success");
      } else {
        showFeedback(data.connection_error || "No Arduino found on USB", "error");
      }
    } catch {
      showFeedback("Arduino reconnect failed", "error");
    } finally {
      setIsSensorBusy(false);
    }
  };

  const handleCalibrateTof = async () => {
    if (isSensorBusy) return;
    setIsSensorBusy(true);
    try {
      const res = await fetch("/api/sensors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "calibrate" }),
      });
      const data = await res.json();
      setSensorDiag(data);
      if (data.success) {
        const b1 = data.tof?.[0]?.baseline_mm ?? "-";
        const b2 = data.tof?.[1]?.baseline_mm ?? "-";
        showFeedback(`ToF calibrated (B1: ${b1}mm, B2: ${b2}mm)`, "success");
      } else {
        showFeedback(data.error || "ToF calibration failed", "error");
      }
    } catch {
      showFeedback("ToF calibration error", "error");
    } finally {
      setIsSensorBusy(false);
    }
  };

  const handleResetSensorCounters = async () => {
    try {
      const res = await fetch("/api/sensors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const data = await res.json();
      setSensorDiag(data);
      showFeedback("Sensor test counters reset", "info");
    } catch {
      showFeedback("Failed to reset counters", "error");
    }
  };

  const handleManualGate = async (trough: 1 | 2 | "all", state: 0 | 1) => {
    try {
      const res = await fetch("/api/sensors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "gate", trough, state }),
      });
      const data = await res.json();
      if (data.success) {
        setSensorDiag((prev) => (prev ? { ...prev, gates: data.gates } : prev));
        const label = trough === "all" ? "Both Gates" : `Trough ${trough} Gate`;
        showFeedback(`${label}: ${state === 0 ? "CLOSED (Buyer 0°)" : "OPEN (Return 90°)"}`, "success");
      } else {
        showFeedback(data.error || "Gate command failed", "error");
      }
    } catch {
      showFeedback("Gate control error", "error");
    }
  };

  const handleGateCycle = async () => {
    if (isSensorBusy) return;
    setIsSensorBusy(true);
    try {
      const res = await fetch("/api/sensors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "gate_cycle" }),
      });
      const data = await res.json();
      if (data.success) {
        showFeedback("Testing gate cycle: Close -> Open -> Close -> Open", "info");
      } else {
        showFeedback(data.error || "Gate cycle failed", "error");
      }
    } catch {
      showFeedback("Gate cycle error", "error");
    } finally {
      setIsSensorBusy(false);
    }
  };

  const handleExitKiosk = async () => {
    if (!confirm("Are you sure you want to exit Kiosk mode and return to the Pi desktop?")) return;
    setIsExiting(true);
    if (recordingActive) {
      await handleStopRecording();
    }
    try {
      await fetch("/api/exit", { method: "POST" });
    } catch {}
    window.close();
  };

  const categories = [
    { id: "fingerlings", label: "Fingerlings" },
    { id: "empty_background", label: "Empty / Background" },
    { id: "dense_flow", label: "High Density" },
    { id: "debris", label: "Debris / Bubbles" },
  ];

  const shortDurationOptions = [10, 12, 15];
  const gainOptions = [
    { val: 1.0, label: "1x Clean" },
    { val: 2.0, label: "2x" },
    { val: 4.0, label: "4x Bright" },
    { val: 8.0, label: "8x Max" },
  ];

  const timedProgressPercent =
    recordingDuration > 0
      ? Math.min(100, Math.round((recordingElapsed / recordingDuration) * 100))
      : 0;

  return (
    <div className="w-full h-full bg-[#1e2022] text-white p-2 flex flex-col font-roboto select-none relative overflow-hidden">
      {/* Floating Notification Toast */}
      {feedbackMsg && (
        <div
          className={`absolute top-12 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-xl text-xs font-bold shadow-2xl flex items-center gap-2 border animate-fade-in ${
            feedbackMsg.type === "success"
              ? "bg-green-600/95 text-white border-green-400"
              : feedbackMsg.type === "error"
              ? "bg-red-600/95 text-white border-red-400"
              : "bg-amber-600/95 text-white border-amber-400"
          }`}
        >
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-row justify-between items-center bg-[#2d3035] px-3 py-1.5 rounded-xl mb-1.5 border border-white/10 shrink-0">
        <div className="flex flex-row items-center gap-2.5">
          <button
            onClick={handleBack}
            className="bg-[#4a4f57] hover:bg-[#5a606a] text-white font-bold px-2.5 py-1 rounded-lg text-xs flex items-center gap-1 active:scale-95 transition-transform"
          >
            ← Back
          </button>
          <div>
            <h1 className="text-xs font-bold tracking-wide">CAMERA CALIBRATION & ML VIDEO COLLECTOR</h1>
            <div className="flex items-center gap-1.5 text-[10px] text-gray-300">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  serviceStatus === "online" ? "bg-green-500 animate-pulse" : "bg-yellow-500 animate-ping"
                }`}
              />
              <span>
                {serviceStatus === "online"
                  ? `Hardware Online (${cameraMode.toUpperCase()}) • Video Dataset Mode`
                  : "Connecting on Port 5000..."}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Camera Source Selector */}
          <div className="flex items-center gap-1 bg-[#1e2022] border border-white/15 rounded-lg px-2 py-0.5">
            <span className="text-[10px] text-gray-400 font-bold uppercase">Camera:</span>
            <select
              value={selectedCamera}
              disabled={serviceStatus !== "online" || recordingActive || isSwitchingCamera}
              onChange={(e) => handleSelectCamera(e.target.value)}
              className="bg-transparent text-white text-[11px] font-bold focus:outline-none cursor-pointer disabled:opacity-50"
            >
              {availableCameras.map((cam) => (
                <option key={cam.id} value={cam.id} className="bg-[#2d3035] text-white">
                  {cam.label}
                </option>
              ))}
            </select>
            <button
              onClick={handleScanCameras}
              disabled={serviceStatus !== "online" || recordingActive || isScanningCameras}
              className="ml-1 bg-[#3e434a] hover:bg-[#4e555e] text-gray-200 font-bold px-2 py-0.5 rounded text-[10px] transition-colors active:scale-95 disabled:opacity-50"
              title="Rescan connected cameras"
            >
              {isScanningCameras ? "Scanning..." : "Rescan"}
            </button>
          </div>

          {/* Sensor & Gate Hardware Test Toggle Button */}
          <button
            onClick={() => setShowSensorTest((prev) => !prev)}
            className={`font-bold px-2.5 py-1 rounded-lg text-[11px] transition-colors border shadow flex items-center gap-1.5 active:scale-95 ${
              showSensorTest
                ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-400"
                : "bg-[#3e434a] hover:bg-[#4e555e] text-white border-white/20"
            }`}
            title="Test Pi-to-Arduino connection, IR, ToF, and Servo Gate mechanisms"
          >
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                arduinoConnected ? "bg-green-400 animate-pulse" : "bg-red-400"
              }`}
            />
            <span>{showSensorTest ? "Camera Controls" : "Test Sensors"}</span>
          </button>

          {/* Live Color Flip Toggle Button */}
          <button
            onClick={handleToggleColor}
            className={`font-bold px-2.5 py-1 rounded-lg text-[11px] transition-colors border shadow flex items-center gap-1 active:scale-95 ${
              colorSwap
                ? "bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-400"
                : "bg-gray-700 hover:bg-gray-600 text-gray-200 border-gray-500"
            }`}
            title="Tap to swap Red and Blue channels if colors look inverted"
          >
            <span>Color Swap:</span>
            <span className="font-mono">{colorSwap ? "ON" : "OFF"}</span>
          </button>

          <button
            onClick={handleExitKiosk}
            disabled={isExiting}
            className="bg-red-600 hover:bg-red-700 text-white font-bold px-3 py-1 rounded-lg text-[11px] transition-colors shadow flex items-center gap-1 active:scale-95"
          >
            {isExiting ? "Exiting..." : "Exit Kiosk"}
          </button>
        </div>
      </div>

      {/* Main Content: Split Grid */}
      <div className="flex flex-1 min-h-0 gap-2 overflow-hidden">
        {/* Left Column: Live Video Feed */}
        <div className="flex-1 bg-black rounded-xl overflow-hidden border border-white/10 relative flex items-center justify-center">
          {serviceStatus === "online" ? (
            <img
              src={streamUrl}
              alt="Live Camera Feed"
              className="w-full h-full object-contain"
              onError={(e) => {
                setTimeout(() => {
                  (e.target as HTMLImageElement).src = `${streamUrl}?r=${Date.now()}`;
                }, 1000);
              }}
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-center p-4 text-gray-400 gap-1.5">
              <span className="w-7 h-7 border-4 border-yellow-400 border-t-transparent rounded-full animate-spin mb-1" />
              <p className="text-xs font-semibold text-gray-200">Connecting to Camera Hardware...</p>
              <p className="text-[10px] text-gray-400">Listening on port 5000</p>
              <button
                onClick={() => pingService()}
                className="mt-1 bg-[#3e434a] hover:bg-[#4e555e] text-white text-[10px] font-bold px-2.5 py-1 rounded-lg border border-white/20 active:scale-95"
              >
                Retry Connection
              </button>
            </div>
          )}

          {/* Video Recording Active Overlay */}
          {recordingActive && (
            <div className="absolute top-2.5 left-2.5 right-2.5 bg-black/85 backdrop-blur-md border border-red-500/80 p-2.5 rounded-xl shadow-2xl flex flex-col gap-1.5 animate-fade-in z-30">
              <div className="flex justify-between items-center text-xs font-bold">
                <span className="text-red-400 flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
                  {recordingMode === "timed"
                    ? `SHORT VIDEO RECORDING (${recordingDuration}s)`
                    : "CONTINUOUS VIDEO RECORDING"}
                </span>
                <span className="font-mono text-yellow-300">
                  {recordingMode === "timed"
                    ? `${recordingElapsed.toFixed(1)}s / ${recordingDuration}s (${timedProgressPercent}%)`
                    : `${formatTime(recordingElapsed)} (${recordingElapsed.toFixed(1)}s)`}
                </span>
                <button
                  onClick={handleStopRecording}
                  className="bg-red-600 hover:bg-red-700 text-white text-[10px] px-2.5 py-0.5 rounded font-bold active:scale-95"
                >
                  Stop & Save
                </button>
              </div>
              {recordingMode === "timed" ? (
                <div className="w-full bg-gray-800 h-2.5 rounded-full overflow-hidden border border-white/20">
                  <div
                    className="bg-gradient-to-r from-amber-500 to-red-500 h-full transition-all duration-150"
                    style={{ width: `${timedProgressPercent}%` }}
                  />
                </div>
              ) : (
                <div className="w-full bg-gray-800 h-2 rounded-full overflow-hidden border border-white/20">
                  <div className="bg-red-500/80 h-full w-full animate-pulse" />
                </div>
              )}
            </div>
          )}

          {/* Clean Bottom Overlay */}
          <div className="absolute bottom-1.5 left-1.5 right-1.5 bg-black/75 backdrop-blur-md px-3 py-1.5 rounded-lg flex justify-between items-center text-[11px] border border-white/10 z-20">
            <span className="truncate max-w-[34%]">
              Tag: <strong className="text-green-400 font-mono">{activeLabel}</strong>
            </span>
            <span className="truncate max-w-[34%]">
              Speed:{" "}
              <strong className="text-cyan-400 font-mono">
                {shutterMode === "auto" ? "Auto" : shutterMode === "fast_500" ? "1/500s" : "1/1000s"}
              </strong>{" "}
              ({gainLevel}x)
            </span>
            <span className="text-right text-gray-300">
              Videos: <strong className="text-yellow-400 font-mono">{sessionCount}</strong>
            </span>
          </div>
        </div>

        {/* Right Column: Touch Controls (Camera Dataset OR Hardware Sensor Test) */}
        <div className="w-[325px] h-full min-h-0 flex flex-col shrink-0">
          <div
            ref={panelScrollRef}
            className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-y-auto touch-scroll pr-1 pb-3"
          >
          {showSensorTest ? (
            <>
              {/* Card 1: Pi <-> Arduino Connection */}
              <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
                <div className="flex justify-between items-center mb-1.5">
                  <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">
                    1. Pi ↔ Arduino Link
                  </h2>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      sensorDiag?.connected
                        ? "bg-green-600/30 text-green-300 border border-green-500/50"
                        : "bg-red-600/30 text-red-300 border border-red-500/50"
                    }`}
                  >
                    {sensorDiag?.connected ? "CONNECTED" : "DISCONNECTED"}
                  </span>
                </div>

                <div className="bg-[#1e2022] rounded-lg px-2 py-1.5 mb-1.5 text-[10px] font-mono text-gray-300 flex flex-col gap-0.5 border border-white/10">
                  <div className="flex justify-between">
                    <span className="text-gray-400">Port:</span>
                    <span className="text-cyan-300">{sensorDiag?.port || "None"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Ping RTT:</span>
                    <span className="text-green-300">
                      {sensorDiag?.last_pong_ms != null ? `${sensorDiag.last_pong_ms} ms` : "Not tested"}
                    </span>
                  </div>
                  {!sensorDiag?.connected && sensorDiag?.connection_error && (
                    <div className="text-red-400 text-[9px] truncate mt-0.5" title={sensorDiag.connection_error}>
                      {sensorDiag.connection_error}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={handlePingArduino}
                    disabled={isSensorBusy || !sensorDiag?.connected}
                    className="bg-cyan-600 hover:bg-cyan-700 disabled:bg-gray-600 disabled:text-gray-400 text-white font-bold py-1.5 rounded-lg text-[11px] active:scale-95 transition-all"
                  >
                    Ping Arduino
                  </button>
                  <button
                    onClick={handleReconnectArduino}
                    disabled={isSensorBusy}
                    className="bg-[#4a4f57] hover:bg-[#5a606a] disabled:opacity-50 text-white font-bold py-1.5 rounded-lg text-[11px] active:scale-95 transition-all"
                  >
                    Reconnect USB
                  </button>
                </div>
              </div>

              {/* Card 2: Servo Trapdoor Gate Controls */}
              <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
                <div className="flex justify-between items-center mb-1.5">
                  <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">
                    2. Servo Gates (D9 & D10)
                  </h2>
                  <button
                    onClick={handleGateCycle}
                    disabled={isSensorBusy || !sensorDiag?.connected || sensorDiag?.gate_cycle_running}
                    className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-600 disabled:text-gray-400 text-white font-bold px-2 py-0.5 rounded text-[10px] active:scale-95"
                  >
                    {sensorDiag?.gate_cycle_running ? "Cycling..." : "Cycle Test"}
                  </button>
                </div>

                <div className="flex flex-col gap-1.5 mb-1.5">
                  {[0, 1].map((idx) => {
                    const isOpen = (sensorDiag?.gates?.[idx] ?? 1) === 1;
                    const troughNum = (idx + 1) as 1 | 2;
                    return (
                      <div
                        key={idx}
                        className="bg-[#1e2022] rounded-lg p-1.5 border border-white/10 flex flex-col gap-1"
                      >
                        <div className="flex justify-between items-center text-[10px]">
                          <span className="font-bold text-gray-200">
                            Trough {troughNum} (Pin {idx === 0 ? "D9" : "D10"})
                          </span>
                          <span
                            className={`font-bold px-1.5 py-0.5 rounded text-[9px] ${
                              isOpen ? "bg-red-600/80 text-white" : "bg-green-600/80 text-white"
                            }`}
                          >
                            {isOpen ? "OPEN • Return (90°)" : "CLOSED • Buyer (0°)"}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            onClick={() => handleManualGate(troughNum, 0)}
                            disabled={!sensorDiag?.connected}
                            className={`py-1 rounded font-bold text-[10px] active:scale-95 transition-all disabled:opacity-40 ${
                              !isOpen
                                ? "bg-green-600 text-white ring-1 ring-white"
                                : "bg-[#3e434a] hover:bg-green-700 text-gray-200"
                            }`}
                          >
                            Close (Buyer)
                          </button>
                          <button
                            onClick={() => handleManualGate(troughNum, 1)}
                            disabled={!sensorDiag?.connected}
                            className={`py-1 rounded font-bold text-[10px] active:scale-95 transition-all disabled:opacity-40 ${
                              isOpen
                                ? "bg-red-600 text-white ring-1 ring-white"
                                : "bg-[#3e434a] hover:bg-red-700 text-gray-200"
                            }`}
                          >
                            Open (Return)
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => handleManualGate("all", 0)}
                    disabled={!sensorDiag?.connected}
                    className="bg-green-700 hover:bg-green-600 disabled:bg-gray-600 disabled:text-gray-400 text-white font-bold py-1.5 rounded-lg text-[10px] active:scale-95"
                  >
                    Close Both Gates
                  </button>
                  <button
                    onClick={() => handleManualGate("all", 1)}
                    disabled={!sensorDiag?.connected}
                    className="bg-red-700 hover:bg-red-600 disabled:bg-gray-600 disabled:text-gray-400 text-white font-bold py-1.5 rounded-lg text-[10px] active:scale-95"
                  >
                    Open Both Gates
                  </button>
                </div>
              </div>

              {/* Card 3: IR Break-Beam Sensors */}
              <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
                <div className="flex justify-between items-center mb-1.5">
                  <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">
                    3. IR Break-Beam (D2 & D3)
                  </h2>
                  <button
                    onClick={handleResetSensorCounters}
                    className="bg-[#3e434a] hover:bg-[#4e555e] text-gray-200 font-bold px-2 py-0.5 rounded text-[10px] active:scale-95"
                  >
                    Reset Counts
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(sensorDiag?.ir || [
                    { trough: 1, pin: "D2", blocked: false, recent_trigger: false, triggers: 0 },
                    { trough: 2, pin: "D3", blocked: false, recent_trigger: false, triggers: 0 },
                  ]).map((ir) => {
                    const active = ir.blocked || ir.recent_trigger;
                    return (
                      <div
                        key={ir.trough}
                        className={`rounded-lg p-1.5 border transition-colors ${
                          active
                            ? "bg-amber-600/30 border-amber-400"
                            : "bg-[#1e2022] border-white/10"
                        }`}
                      >
                        <div className="flex justify-between items-center text-[10px] mb-1">
                          <span className="font-bold text-gray-200">IR {ir.trough}</span>
                          <span className="font-mono text-gray-400">{ir.pin}</span>
                        </div>
                        <div
                          className={`text-center font-bold text-[10px] py-0.5 rounded mb-1 ${
                            ir.blocked
                              ? "bg-red-600 text-white animate-pulse"
                              : ir.recent_trigger
                              ? "bg-amber-500 text-black"
                              : "bg-green-700/70 text-green-100"
                          }`}
                        >
                          {ir.blocked ? "BLOCKED" : ir.recent_trigger ? "TRIGGERED!" : "CLEAR"}
                        </div>
                        <div className="text-center text-[10px] font-mono text-gray-300">
                          Hits: <strong className="text-yellow-300">{ir.triggers}</strong>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Card 4: VL53L0X ToF Sensors (via TCA9548A) */}
              <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
                <div className="flex justify-between items-center mb-1.5">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">
                      4. ToF (VL53L0X)
                    </h2>
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                        sensorDiag?.tca_ok
                          ? "bg-green-600/30 text-green-300 border border-green-500/40"
                          : "bg-red-600/30 text-red-300 border border-red-500/40"
                      }`}
                    >
                      TCA: {sensorDiag?.tca_ok ? "OK" : "NO"}
                    </span>
                  </div>
                  <button
                    onClick={handleCalibrateTof}
                    disabled={isSensorBusy || !sensorDiag?.connected}
                    className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-600 disabled:text-gray-400 text-white font-bold px-2 py-0.5 rounded text-[10px] active:scale-95"
                  >
                    Calibrate
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(sensorDiag?.tof || [
                    { trough: 1, channel: 0, detected: false, distance_mm: null, baseline_mm: 120, recent_trigger: false, triggers: 0 },
                    { trough: 2, channel: 1, detected: false, distance_mm: null, baseline_mm: 120, recent_trigger: false, triggers: 0 },
                  ]).map((tof) => (
                    <div
                      key={tof.trough}
                      className={`rounded-lg p-1.5 border transition-colors ${
                        tof.recent_trigger
                          ? "bg-cyan-600/30 border-cyan-400"
                          : "bg-[#1e2022] border-white/10"
                      }`}
                    >
                      <div className="flex justify-between items-center text-[10px] mb-1">
                        <span className="font-bold text-gray-200">ToF {tof.trough} (Ch {tof.channel})</span>
                        <span
                          className={`text-[9px] font-bold px-1 rounded ${
                            tof.detected ? "bg-green-600/60 text-green-100" : "bg-red-600/60 text-red-100"
                          }`}
                        >
                          {tof.detected ? "OK" : "OFF"}
                        </span>
                      </div>
                      <div className="text-center font-mono text-sm font-bold text-cyan-300 leading-tight">
                        {tof.distance_mm != null ? `${tof.distance_mm} mm` : "-- mm"}
                      </div>
                      <div className="flex justify-between text-[9px] font-mono text-gray-400 mt-1">
                        <span>Base:{tof.baseline_mm}</span>
                        <span>Hits:<strong className="text-yellow-300">{tof.triggers}</strong></span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Card 1: Category Selection */}
          <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
            <h2 className="text-[11px] font-bold text-gray-300 mb-1 uppercase tracking-wider">1. Category / Tag</h2>
            <div className="grid grid-cols-2 gap-1 mb-1.5">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => {
                    setSelectedLabel(cat.id);
                    setCustomLabel("");
                  }}
                  disabled={recordingActive}
                  className={`py-1 px-1.5 rounded-lg font-bold text-left text-[11px] transition-all truncate ${
                    selectedLabel === cat.id && !customLabel
                      ? "bg-green-600 text-white shadow ring-2 ring-white/80"
                      : "bg-[#3e434a] text-gray-200 hover:bg-[#4a5058]"
                  } ${recordingActive ? "opacity-60 cursor-not-allowed" : ""}`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              placeholder="Or custom tag (e.g. batch_fry_1)..."
              value={customLabel}
              disabled={recordingActive}
              onChange={(e) => setCustomLabel(e.target.value)}
              className="w-full bg-[#1e2022] border border-white/20 rounded-lg px-2 py-1 text-white font-mono text-[11px] focus:outline-none focus:border-green-500 disabled:opacity-60"
            />
          </div>

          {/* Card 2: Motion Freeze & Exposure Controls */}
          <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
            <div className="flex justify-between items-center mb-1">
              <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">2. Motion Freeze (Shutter)</h2>
              <span className="text-[10px] text-cyan-400 font-mono">
                {shutterMode === "auto" ? "AEC Auto" : shutterMode === "fast_500" ? "2000µs" : "1000µs"}
              </span>
            </div>

            {/* Shutter Speed Presets */}
            <div className="grid grid-cols-3 gap-1 mb-1.5">
              <button
                onClick={() => handleSetExposure("auto", gainLevel)}
                className={`py-1 rounded-lg font-bold text-[10px] transition-all flex flex-col items-center justify-center ${
                  shutterMode === "auto"
                    ? "bg-cyan-600 text-white shadow ring-1 ring-white"
                    : "bg-[#3e434a] text-gray-300 hover:bg-[#4a5058]"
                }`}
              >
                <span>Auto</span>
                <span className="text-[8px] font-normal opacity-80">Room Light</span>
              </button>

              <button
                onClick={() => handleSetExposure("fast_500", gainLevel)}
                className={`py-1 rounded-lg font-bold text-[10px] transition-all flex flex-col items-center justify-center ${
                  shutterMode === "fast_500"
                    ? "bg-cyan-600 text-white shadow ring-1 ring-white"
                    : "bg-[#3e434a] text-gray-300 hover:bg-[#4a5058]"
                }`}
              >
                <span>1/500s</span>
                <span className="text-[8px] font-normal opacity-80">Fast Hands</span>
              </button>

              <button
                onClick={() => handleSetExposure("ultra_1000", gainLevel)}
                className={`py-1 rounded-lg font-bold text-[10px] transition-all flex flex-col items-center justify-center ${
                  shutterMode === "ultra_1000"
                    ? "bg-cyan-600 text-white shadow ring-1 ring-white"
                    : "bg-[#3e434a] text-gray-300 hover:bg-[#4a5058]"
                }`}
              >
                <span>1/1000s</span>
                <span className="text-[8px] font-normal opacity-80">Fast Fry/Fish</span>
              </button>
            </div>

            {/* Brightness / Gain Boost Multiplier */}
            <div className="flex items-center justify-between text-[10px] text-gray-400 mb-1">
              <span>Sensor Brightness Boost:</span>
              <span className="font-mono text-yellow-300">{gainLevel}x</span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {gainOptions.map((g) => (
                <button
                  key={g.val}
                  onClick={() => handleSetExposure(shutterMode, g.val)}
                  className={`py-0.5 rounded text-[10px] font-bold transition-all text-center ${
                    gainLevel === g.val
                      ? "bg-amber-600 text-white ring-1 ring-white"
                      : "bg-[#1e2022] text-gray-300 hover:bg-[#333]"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {/* Card 3: Short Video Duration Selector */}
          <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 shrink-0">
            <div className="flex justify-between items-center mb-1">
              <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">3. Short Clip Duration</h2>
              <span className="text-[10px] text-amber-400 font-mono">{shortDuration}s clip</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {shortDurationOptions.map((sec) => (
                <button
                  key={sec}
                  onClick={() => setShortDuration(sec)}
                  disabled={recordingActive}
                  className={`py-1 rounded-lg font-bold text-[11px] transition-all flex items-center justify-center gap-1 ${
                    shortDuration === sec
                      ? "bg-amber-600 text-white shadow ring-2 ring-white/80"
                      : "bg-[#3e434a] text-gray-200 hover:bg-[#4a5058]"
                  } ${recordingActive ? "opacity-60 cursor-not-allowed" : ""}`}
                >
                  {sec} Secs
                </button>
              ))}
            </div>
          </div>

          {/* Card 4: Video Recording Controls */}
          <div className="bg-[#2d3035] p-2 rounded-xl border border-white/10 flex flex-col gap-1.5 shrink-0">
            <h2 className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">4. Record Video</h2>

            {recordingActive ? (
              <button
                onClick={handleStopRecording}
                disabled={isBusy}
                className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-3 px-2 rounded-xl text-sm shadow-lg flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 border border-red-400"
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <span>STOP & SAVE VIDEO</span>
                </div>
                <span className="text-[10px] text-red-100 font-mono">
                  {recordingMode === "timed"
                    ? `Timed Clip: ${recordingRemaining.toFixed(1)}s remaining`
                    : `Elapsed: ${formatTime(recordingElapsed)} (Manual Mode)`}
                </span>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {/* Free-Length Continuous Video Button */}
                <button
                  onClick={handleStartContinuous}
                  disabled={serviceStatus !== "online" || isBusy}
                  className={`font-bold py-2.5 px-1 rounded-xl text-xs shadow-md flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 ${
                    serviceStatus === "online" && !isBusy
                      ? "bg-green-600 hover:bg-green-700 text-white cursor-pointer"
                      : "bg-gray-600 text-gray-400 cursor-not-allowed"
                  }`}
                >
                  <span className="font-bold">RECORD VIDEO</span>
                  <span className="text-[8px] text-green-200 font-normal truncate">
                    (As long as you want)
                  </span>
                </button>

                {/* Short Timed Video Button (10-15s) */}
                <button
                  onClick={handleStartShortVideo}
                  disabled={serviceStatus !== "online" || isBusy}
                  className={`font-bold py-2.5 px-1 rounded-xl text-xs shadow-md flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 ${
                    serviceStatus === "online" && !isBusy
                      ? "bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
                      : "bg-gray-600 text-gray-400 cursor-not-allowed"
                  }`}
                >
                  <span className="font-bold">SHORT ({shortDuration}s)</span>
                  <span className="text-[8px] text-amber-200 font-normal truncate">
                    (Auto-stops at {shortDuration}s)
                  </span>
                </button>
              </div>
            )}

            {lastSaved && (
              <div className="text-[10px] text-gray-400 truncate text-center font-mono mt-0.5">
                Last saved: <span className="text-green-400">{lastSaved}</span>
              </div>
            )}
          </div>
            </>
          )}
          </div>

          {(canScrollUp || canScrollDown) && (
            <div className="grid grid-cols-2 gap-1.5 pt-1.5 shrink-0">
              <button
                type="button"
                onClick={() => scrollPanelBy(-180)}
                disabled={!canScrollUp}
                className="bg-[#3e434a] hover:bg-[#4e555e] disabled:bg-[#2a2d31] disabled:text-gray-500 text-white font-bold py-1.5 rounded-lg text-[11px] border border-white/15 active:scale-95 transition-all"
              >
                ▲ Scroll Up
              </button>
              <button
                type="button"
                onClick={() => scrollPanelBy(180)}
                disabled={!canScrollDown}
                className="bg-[#3e434a] hover:bg-[#4e555e] disabled:bg-[#2a2d31] disabled:text-gray-500 text-white font-bold py-1.5 rounded-lg text-[11px] border border-white/15 active:scale-95 transition-all"
              >
                ▼ Scroll Down
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
