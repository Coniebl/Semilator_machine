import { NextResponse } from "next/server";

const SERVICE_BASE = "http://127.0.0.1:5000";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const refresh = searchParams.get("refresh") === "1" ? "?refresh=1" : "";
    const res = await fetch(`${SERVICE_BASE}/sensors/status${refresh}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      return NextResponse.json(
        { success: false, connected: false, error: `Hardware service returned ${res.status}` },
        { status: res.status }
      );
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        connected: false,
        error: err?.message || "Hardware service offline on port 5000",
      },
      { status: 502 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { action, trough, state } = body;

    if (action === "ping") {
      const res = await fetch(`${SERVICE_BASE}/sensors/ping`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(3500),
      });
      return NextResponse.json(await res.json());
    }

    if (action === "calibrate") {
      const res = await fetch(`${SERVICE_BASE}/sensors/calibrate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(5000),
      });
      return NextResponse.json(await res.json());
    }

    if (action === "reconnect") {
      const res = await fetch(`${SERVICE_BASE}/sensors/reconnect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(6000),
      });
      return NextResponse.json(await res.json());
    }

    if (action === "reset") {
      const res = await fetch(`${SERVICE_BASE}/sensors/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(3000),
      });
      return NextResponse.json(await res.json());
    }

    if (action === "gate") {
      const res = await fetch(`${SERVICE_BASE}/sensors/gate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trough, state }),
        signal: AbortSignal.timeout(3000),
      });
      return NextResponse.json(await res.json());
    }

    if (action === "gate_cycle") {
      const res = await fetch(`${SERVICE_BASE}/sensors/gate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cycle" }),
        signal: AbortSignal.timeout(3000),
      });
      return NextResponse.json(await res.json());
    }

    return NextResponse.json({ success: false, error: "Invalid sensor action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to reach hardware service" },
      { status: 502 }
    );
  }
}
