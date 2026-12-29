import { useRef, useEffect, useState } from "react";
import { Clock3, X } from "lucide-react";
import { aiWork } from "../../services/aiApi";
import "./AiWorkPanel.css";
const periods = {
  today: "Bugün",
  yesterday: "Dün",
  week: "Bu hafta",
  month: "Bu ay",
  all: "Tümü",
};
const repeats = {
  once: "Şimdi bir kez",
  daily: "Her gün",
  weekday: "Hafta içi",
  weekly: "Haftada bir",
};
const days = [
  "Pazar",
  "Pazartesi",
  "Salı",
  "Çarşamba",
  "Perşembe",
  "Cuma",
  "Cumartesi",
];
const states = {
  ready: "Planlandı",
  running: "Çalışıyor",
  done: "Tamamlandı",
  failed: "Başarısız",
  paused: "Duraklatıldı",
  restricted: "Yetki kaldırıldı",
};
const date = (n) =>
  new Date(n).toLocaleString("tr-TR", {
    timeZone: "Europe/Istanbul",
    dateStyle: "short",
    timeStyle: "short",
  });
const initial = {
  tools: [],
  time: "09:00",
  period: "today",
  repeat: "once",
  weekday: 1,
};
function Results({ rows }) {
  return rows.map((r) => (
    <p key={r.key} className={r.failed ? "aw-error" : ""}>
      {r.summary}
    </p>
  ));
}
export default function AiWorkPanel({
  slug,
  owner,
  request,
  onConsume,
  onAnalyze,
}) {
  const dialog = useRef(null),
    sequence = useRef(0),
    lock = useRef(false);
  const [plan, setPlan] = useState(initial),
    [prompt, setPrompt] = useState(""),
    [preview, setPreview] = useState([]);
  const [catalog, setCatalog] = useState([]),
    [items, setItems] = useState([]),
    [usage, setUsage] = useState(null),
    [limit, setLimit] = useState("");
  const [policy, setPolicy] = useState(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [info, setInfo] = useState("");
  function edit(p) {
    setPlan(p);
    setPreview([]);
    setInfo("");
    setError("");
  }
  async function refresh() {
    const n = ++sequence.current;
    const r = await aiWork(slug, "list");
    if (n === sequence.current) {
      setItems(r.items);
      setCatalog(r.catalog);
    }
  }
  async function perform(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setInfo("");
    try {
      await fn();
    } catch (e) {
      setError(e?.message || "İşlem doğrulanamadı. Yenileyin.");
      await refresh().catch(() => {});
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function parse(text) {
    edit(initial);
    return aiWork(slug, "plan", { message: text }).then((r) => edit(r.plan));
  }
  function open(text) {
    if (!dialog.current.open) dialog.current.showModal();
    perform(async () => {
      await refresh();
      if (owner) {
        setPolicy(
          (await aiWork(slug, "reportPolicy").catch(() => null))?.policy,
        );
        const r = await aiWork(slug, "budget").catch(() => null);
        setUsage(r?.usage);
        setLimit(String(r?.usage?.limit ?? 0));
      }
      if (text) {
        setPrompt(text);
        await parse(text);
      }
    });
  }
  useEffect(() => {
    const poll = () => {
      if (!document.hidden && !lock.current) refresh().catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 180000);
    return () => {
      clearInterval(timer);
      sequence.current++;
    };
  }, [slug]);
  useEffect(() => {
    if (request && !busy) {
      open(request.message);
      onConsume();
    }
  }, [request, busy]);
  function command(op, item) {
    if (
      op === "remove" &&
      !window.confirm("Görev ve sonuç geçmişi silinsin mi?")
    )
      return;
    perform(async () => {
      await aiWork(slug, op, { id: item.id, revision: item.revision });
      await refresh();
    });
  }
  const unread = items.filter((w) => w.unread).length;
  const dated = catalog.some((c) => plan.tools.includes(c.key) && c.dated);
  const field = (key, opts, label) => (
    <label>
      {label}
      <select
        value={plan[key]}
        onChange={(e) =>
          edit({
            ...plan,
            [key]: key === "weekday" ? Number(e.target.value) : e.target.value,
          })
        }
      >
        {Object.entries(opts).map(([k, name]) => (
          <option key={k} value={k}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <button type="button" className="aw-open" onClick={() => open()}>
        <Clock3 size={16} /> Görevlerim {unread > 0 && <b>{unread}</b>}
      </button>
      <dialog ref={dialog} className="aw-dialog" aria-label="Görevlerim">
        <header>
          <div>
            <strong>Görevlerim</strong>
            <small>{slug} · Türkiye saati</small>
          </div>
          <button
            type="button"
            onClick={() => dialog.current.close()}
            aria-label="Kapat"
          >
            <X size={18} />
          </button>
        </header>
        <fieldset disabled={busy}>
          <div className="aw-row">
            <input
              maxLength={1000}
              aria-label="Görev isteği"
              placeholder="Her sabah 09:00 gelen irsaliyeleri ve üretimi kontrol et"
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                edit(initial);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  perform(() => parse(prompt));
                }
              }}
            />
            <button
              type="button"
              disabled={!prompt.trim()}
              onClick={() => perform(() => parse(prompt))}
            >
              Planı hazırla
            </button>
          </div>
          <p>
            Yalnızca seçilen raporlar çalışır. Kayıtlar değişmez. Zamanlanmış
            kontroller sohbet kapalıyken de çalışır ve sonuçlar burada görünür.
          </p>
          <div className="aw-grid">
            {catalog.map(({ key, label }) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={plan.tools.includes(key)}
                  onChange={(e) =>
                    edit({
                      ...plan,
                      tools: e.target.checked
                        ? [...plan.tools, key]
                        : plan.tools.filter((k) => k !== key),
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {!catalog.length && !busy && (
            <p>Bu firma için yetkili rapor bulunamadı.</p>
          )}
          <div className="aw-row">
            {dated && field("period", periods, "Tarihli kayıtlar")}
            {field("repeat", repeats, "Tekrar")}
            {plan.repeat === "weekly" && field("weekday", days, "Gün")}
            {plan.repeat !== "once" && (
              <label>
                Saat
                <input
                  type="time"
                  value={plan.time}
                  onChange={(e) => edit({ ...plan, time: e.target.value })}
                />
              </label>
            )}
          </div>
          {plan.repeat !== "once" && (
            <small>
              Belirtilen saatten sonraki ilk uygun zamanlayıcı turunda çalışır.
            </small>
          )}
          <div className="aw-row">
            <button
              type="button"
              disabled={!plan.tools.length}
              onClick={() =>
                perform(async () =>
                  setPreview((await aiWork(slug, "preview", { plan })).results),
                )
              }
            >
              Önizle
            </button>
            <button
              type="button"
              className="aw-primary"
              disabled={!plan.tools.length || !plan.time}
              onClick={() =>
                perform(async () => {
                  await aiWork(slug, "save", { plan });
                  edit(initial);
                  setPrompt("");
                  setInfo("Görev kaydedildi.");
                  await refresh();
                })
              }
            >
              {plan.repeat === "once" ? "Çalıştır ve sakla" : "Görevi kaydet"}
            </button>
            {onAnalyze && (
              <button
                type="button"
                disabled={!plan.tools.length}
                onClick={() => {
                  dialog.current.close();
                  onAnalyze(plan);
                }}
              >
                AI ile yorumla
              </button>
            )}
          </div>
          <Results rows={preview} />
          <div role="status">{busy ? "İşleniyor…" : info}</div>
          {error && (
            <div className="aw-error" role="alert">
              {error}
            </div>
          )}
          <div className="aw-row">
            <strong>Kayıtlı görevler ({items.length}/40)</strong>
            <button type="button" onClick={() => perform(refresh)}>
              Yenile
            </button>
          </div>
          {items.map((w) => (
            <article key={w.id}>
              <strong>
                {w.unread ? "● Yeni · " : ""}
                {states[w.status]}
              </strong>{" "}
              {w.tools
                .map((k) => catalog.find((c) => c.key === k)?.label)
                .join(" / ")}
              {w.repeat && (
                <small>
                  {repeats[w.repeat]} {w.repeat === "weekly" && days[w.weekday]}{" "}
                  {w.repeat !== "once" && w.time}{" "}
                  {w.tools.some(
                    (k) => catalog.find((c) => c.key === k)?.dated,
                  ) && " · " + periods[w.period]}{" "}
                  {w.status === "ready" && " · Sıradaki " + date(w.due)}
                </small>
              )}
              {w.history.length > 0 && (
                <>
                  <small>Son kontrol {date(w.history[0].at)}</small>
                  <Results rows={w.history[0].results} />
                </>
              )}
              {w.history.length > 1 && (
                <details>
                  <summary>Önceki sonuçlar</summary>
                  {w.history.slice(1).map((h) => (
                    <div key={h.at}>
                      <small>{date(h.at)}</small>
                      <Results rows={h.results} />
                    </div>
                  ))}
                </details>
              )}
              <div className="aw-row">
                {w.unread && w.status !== "running" && (
                  <button type="button" onClick={() => command("seen", w)}>
                    Okudum
                  </button>
                )}
                {["done", "ready", "failed"].includes(w.status) && (
                  <button type="button" onClick={() => command("run", w)}>
                    Şimdi çalıştır
                  </button>
                )}
                {w.status === "ready" && (
                  <button type="button" onClick={() => command("pause", w)}>
                    Duraklat
                  </button>
                )}
                {w.status === "paused" && (
                  <button type="button" onClick={() => command("resume", w)}>
                    Devam et
                  </button>
                )}
                <button type="button" onClick={() => command("remove", w)}>
                  Sil
                </button>
              </div>
            </article>
          ))}
          {owner && policy && (
            <details>
              <summary>Firma rapor izinleri · {slug}</summary>
              <p>
                Seçim bu firmadaki bütün kullanıcılar için geçerlidir.
                Kullanıcıların modül yetkileri ayrıca kontrol edilir. Kapatılan
                raporu içeren görevler durur.
              </p>
              <div className="aw-grid">
                {policy.catalog.map(({ key, label }) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={policy.enabled.includes(key)}
                      onChange={(e) =>
                        setPolicy({
                          ...policy,
                          enabled: e.target.checked
                            ? [...policy.enabled, key]
                            : policy.enabled.filter((k) => k !== key),
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  perform(async () => {
                    const updated = await aiWork(slug, "savePolicy", {
                      enabled: policy.enabled,
                      revision: policy.revision,
                    });
                    setPolicy(updated.policy);
                    edit(initial);
                    await refresh();
                    setInfo("Rapor izinleri kaydedildi.");
                  })
                }
              >
                Firma izinlerini kaydet
              </button>
            </details>
          )}
          {owner && usage && (
            <details>
              <summary>
                Firma sohbet eşiği · {usage.month} · {usage.used ?? "Ölçüm yok"}{" "}
                token
              </summary>
              <p>
                Ölçülen kullanım eşiğe ulaşınca yeni AI sohbet çağrıları durur.
                Eşzamanlı çağrılar sınırı aşabilir. 0 sınırı kaldırır. Raporlar
                model çağırmaz.
              </p>
              <div className="aw-row">
                <input
                  aria-label="Aylık token eşiği"
                  type="number"
                  min="0"
                  max="1000000000"
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                />
                <button
                  type="button"
                  disabled={!limit}
                  onClick={() =>
                    perform(async () => {
                      setUsage(
                        (
                          await aiWork(slug, "saveBudget", {
                            limit: Number(limit),
                          })
                        ).usage,
                      );
                      setInfo("Firma eşiği kaydedildi.");
                    })
                  }
                >
                  Eşiği kaydet
                </button>
              </div>
            </details>
          )}
        </fieldset>
      </dialog>
    </>
  );
}
