# PROTEUS helyi ügynök-tábla

Helyi, jóváhagyás-központú Ollama/Codex javaslattábla. Alapértelmezésben csak `127.0.0.1`-re szabad kötni, és a `MINI_KRAIKEN_TOKEN` kötelező.

```powershell
cd tools/mini-kraiken
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:MINI_KRAIKEN_TOKEN = 'helyi-erős-token'
$env:PROTEUS_REPO_ROOT = 'F:\github\Proteus\proteus2035-pillar2'
uvicorn app:app --host 127.0.0.1 --port 8090
```

Nyisd meg: `http://127.0.0.1:8090`. A Codex-ág `--sandbox read-only` módban fut; jóváhagyás csak a döntésnaplóba ment, nem hajt végre további műveletet.
