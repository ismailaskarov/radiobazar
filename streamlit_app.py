import os, pathlib, sqlite3, requests
import streamlit as st
import streamlit.components.v1 as components

ROOT = pathlib.Path(__file__).parent
DB = ROOT / "data" / "notes.db"
st.set_page_config(page_title="Radio Bazar: team preview", layout="wide")
st.title("Radio Bazar: team preview")

def conn():
    DB.parent.mkdir(exist_ok=True)
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY, ts TEXT DEFAULT CURRENT_TIMESTAMP, name TEXT, kind TEXT, text TEXT)")
    return c

@st.cache_data
def page():
    html = (ROOT / "public/index.html").read_text()
    css = (ROOT / "public/style.css").read_text()
    js = (ROOT / "public/app.js").read_text()
    return (html.replace('<link rel="stylesheet" href="style.css">', f"<style>{css}</style>")
                .replace('<script src="app.js"></script>', f"<script>{js}</script>"))

tab1, tab2, tab3 = st.tabs(["Preview", "Team notes", "Backend"])

with tab1:
    st.caption("Standalone demo: the page runs without the server, so chat messages stay in your own browser.")
    components.html(page(), height=900, scrolling=True)

with tab2:
    with st.form("note", clear_on_submit=True):
        name = st.text_input("Your name")
        kind = st.selectbox("Topic", ["Concept", "Design", "Content", "Programme", "Tech", "Other"])
        text = st.text_area("Idea or comment")
        if st.form_submit_button("Add") and name.strip() and text.strip():
            with conn() as c:
                c.execute("INSERT INTO notes(name, kind, text) VALUES (?,?,?)", (name.strip(), kind, text.strip()))
    with conn() as c:
        rows = c.execute("SELECT ts, name, kind, text FROM notes ORDER BY id DESC").fetchall()
    for ts, n, k, t in rows:
        with st.container(border=True):
            st.caption(f"{ts} | {n} | {k}")
            st.write(t)
    st.caption("Note: on Streamlit Community Cloud the notes file resets when the app restarts. Copy important ideas out.")

with tab3:
    url = st.text_input("Backend URL (when deployed)", os.getenv("BACKEND_URL", ""), placeholder="https://radiobazar.eu.org")
    if url:
        if st.button("Check backend"):
            try:
                st.json(requests.get(url.rstrip("/") + "/api/health", timeout=5).json())
                st.json(requests.get(url.rstrip("/") + "/api/status", timeout=5).json())
            except Exception as e:
                st.error(f"Not reachable: {e}")
        if st.checkbox("Embed the live site"):
            components.iframe(url, height=900, scrolling=True)
    else:
        st.info("Backend not deployed yet. Use the Preview tab for now.")
