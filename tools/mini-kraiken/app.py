import json
import os
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

ROOT = Path(__file__).parent
REPO_ROOT = Path(os.getenv("PROTEUS_REPO_ROOT", ROOT.parent.parent)).resolve()
BOARD = ROOT / "board.json"
DECISIONS = ROOT / "decisions.md"
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
LOCAL_TOKEN = os.getenv("MINI_KRAIKEN_TOKEN", "")
MAX_PROMPT = 12_000
app = FastAPI(title="PROTEUS Local Agent Board")


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    prompt: str = Field(min_length=1, max_length=MAX_PROMPT)
    agent: Literal["ollama", "codex"] = "ollama"
    model: str = Field(default="qwen2.5-coder:7b", min_length=1, max_length=100)


class Decision(BaseModel):
    action: Literal["approve", "reject"]
    note: str = Field(default="", max_length=2000)


def auth(token: str | None) -> None:
    if not LOCAL_TOKEN or token != LOCAL_TOKEN:
        raise HTTPException(status_code=401, detail="Authentication required")


def load() -> dict:
    if not BOARD.exists():
        return {"tasks": []}
    try:
        return json.loads(BOARD.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=500, detail="Board storage is unavailable") from exc


def save(data: dict) -> None:
    fd, name = tempfile.mkstemp(prefix="board-", suffix=".json", dir=ROOT)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(name, BOARD)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def context() -> str:
    if not DECISIONS.exists():
        return ""
    return DECISIONS.read_text(encoding="utf-8")[-6000:]


async def ollama(model: str, prompt: str) -> str:
    messages = []
    if context():
        messages.append({"role": "system", "content": "Approved local decisions:\n" + context()})
    messages.append({"role": "user", "content": prompt})
    async with httpx.AsyncClient(timeout=120) as client:
        response = await client.post(OLLAMA_URL, json={"model": model, "messages": messages, "stream": False})
        response.raise_for_status()
        content = response.json().get("message", {}).get("content")
        if not isinstance(content, str):
            raise RuntimeError("Invalid Ollama response")
        return content[:20_000]


def codex(prompt: str, model: str) -> str:
    # Keep Codex requests self-contained; do not feed prior decisions back into
    # the CLI conversation, which can create recursive context and ambiguity.
    full = prompt
    codex_entry = Path(os.getenv("CODEX_ENTRYPOINT", str(Path.home() / "AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js")))
    command = ["node", str(codex_entry), "exec", "--sandbox", "read-only",
               "-c", "approval_policy=never", "--model", model,
               "--skip-git-repo-check", full]
    result = subprocess.run(
        command,
        cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=180, check=False,
    )
    if result.returncode:
        diagnostics = [line.strip() for line in result.stderr.splitlines() if line.strip()]
        combined = diagnostics + [line.strip() for line in result.stdout.splitlines() if line.strip()]
        safe_diagnostic = " | ".join(combined[:12])[:2000] or "no diagnostic"
        print(f"Codex CLI failed: returncode={result.returncode}; diagnostic={safe_diagnostic}", flush=True)
        raise RuntimeError("Codex CLI failed")
    return result.stdout[-20_000:]


@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")


@app.get("/api/tasks")
def tasks(x_mini_kraiken_token: str | None = Header(default=None)):
    auth(x_mini_kraiken_token)
    return load()["tasks"]


@app.post("/api/tasks")
async def create(payload: TaskCreate, x_mini_kraiken_token: str | None = Header(default=None)):
    auth(x_mini_kraiken_token)
    try:
        proposal = await ollama(payload.model, payload.prompt) if payload.agent == "ollama" else codex(payload.prompt, payload.model)
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Agent invocation failed") from exc
    data = load()
    task = {"id": uuid4().hex, "title": payload.title, "agent": payload.agent, "model": payload.model,
            "prompt": payload.prompt, "proposal": proposal, "status": "pending_approval",
            "created_at": datetime.now(timezone.utc).isoformat()}
    data["tasks"].insert(0, task)
    save(data)
    return task


@app.post("/api/tasks/{task_id}/decide")
def decide(task_id: str, decision: Decision, x_mini_kraiken_token: str | None = Header(default=None)):
    auth(x_mini_kraiken_token)
    data = load()
    for task in data["tasks"]:
        if task["id"] == task_id:
            if task["status"] != "pending_approval":
                raise HTTPException(status_code=409, detail="Task already decided")
            task["status"] = "approved" if decision.action == "approve" else "rejected"
            task["note"] = decision.note
            save(data)
            if decision.action == "approve":
                with DECISIONS.open("a", encoding="utf-8") as handle:
                    handle.write(f"\n## {task['title']} ({task['agent']})\n\n{task['proposal']}\n")
                    if decision.note:
                        handle.write(f"\nNote: {decision.note}\n")
            return task
    raise HTTPException(status_code=404, detail="Task not found")
