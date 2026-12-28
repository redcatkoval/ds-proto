// Один и тот же набор компонентов в каждом бренде: код общий, отличаются только значения бренда.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button, Checkbox, MiniCard, NavigationItem, Panel, SearchInput, Select, StatusBadge, Switch, Tabs, Tag, TextInput, Toggle } from "@ds/ui";
import { brandById, resolved, screenUrl, snapshot } from "../data";
import { BrandScope } from "../scope";
import { PageHead, Section } from "../ui";

export function BrandSample({ id }: { id: string }) {
  const [tab, setTab] = useState("details");
  const [view, setView] = useState("week");
  const [on, setOn] = useState(true);
  const [push, setPush] = useState(true);
  const [email, setEmail] = useState("ana.ferreira@mail.pt");
  const [wrong, setWrong] = useState("ana.ferreira@");
  const [q, setQ] = useState("");
  const [country, setCountry] = useState("pt");
  return (
    <BrandScope brand={id} className="d-brand-sample">
      <div className="d-brand-sample__row"><Button variant="primary" size="md">Save</Button><Button size="md">Cancel</Button></div>
      <div className="d-brand-sample__row"><Button variant="primary">Save</Button><Button>Cancel</Button><Button variant="ghost">Skip</Button><Button variant="danger">Delete</Button><Button variant="primary" disabled>Save</Button></div>
      <div className="d-brand-sample__row"><Tag color="accent">New</Tag><Tag color="green">Live</Tag><Tag color="grey">Draft</Tag><StatusBadge tone="success">Paid</StatusBadge><StatusBadge tone="danger">Failed</StatusBadge></div>
      <TextInput id={`bs-email-${id}`} label="Email" type="email" value={email} onChange={setEmail} />
      <TextInput id={`bs-wrong-${id}`} label="Email with an error" type="email" value={wrong} onChange={setWrong} error="Enter the full address" />
      <Select id={`bs-country-${id}`} label="Country" value={country} onChange={setCountry} options={[{ value: "pt", label: "Portugal" }, { value: "ro", label: "Romania" }]} />
      <SearchInput label={`Search ${id}`} value={q} onChange={setQ} placeholder="Search" />
      <Tabs label={`Sections ${id}`} value={tab} onChange={setTab} items={[{ id: "details", label: "Details" }, { id: "variants", label: "Variants", count: 3 }]} />
      <div className="d-brand-sample__row"><NavigationItem label="Orders" href="#/brands/compare" icon="receipt" count={2} active /><NavigationItem label="Products" href="#/brands/compare" icon="package" /></div>
      <Toggle label={`Period ${id}`} value={view} onChange={setView} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} />
      <div className="d-brand-sample__row"><Checkbox label="Email me" checked={on} onChange={setOn} /><Switch label="Push" checked={push} onChange={setPush} /></div>
      <MiniCard title="Revenue" value="€12,480" caption="last 30 days" tag={{ label: "+8%", color: "green" }} />
      <Panel title="Delivery" description="Two parcels left to pack"><p className="d-brand-sample__text">The card takes its radius, surface and shadow from the brand.</p></Panel>
    </BrandScope>
  );
}

const show = (type: string, v: string) => (type === "font" ? v.split(",")[0].replace(/"/g, "") : type === "shadow" ? (v === "none" ? "нет" : "есть") : v === "999px" ? "полное" : v);

export function SlotTable({ ids }: { ids: string[] }) {
  const groups = [...new Set(resolved.slots.map((s) => s.group))];
  return (
    <div className="d-tablewrap"><table className="d-table">
      <thead><tr><th>Что</th>{ids.map((id) => <th key={id}>{brandById[id]?.name}</th>)}</tr></thead>
      {groups.map((g) => (
        <tbody key={g}>
          <tr className="d-table__group"><th colSpan={ids.length + 1}>{g}</th></tr>
          {resolved.slots.filter((s) => s.group === g).map((s) => (
            <tr key={s.key}>
              <td>{s.title}<div className="d-muted d-small"><code>{s.key}</code>{s.about ? ` ${s.about}` : ""}</div></td>
              {ids.map((id) => {
                const v = s.values[id];
                const ramp = s.type === "ramp" ? resolved.brands[id].ramps[s.key as "accent" | "neutral"][resolved.brands[id].themes[0]] : null;
                return (
                  <td key={id} className={v.own ? undefined : "d-muted"}>
                    {ramp ? <span className="d-mini-ramp">{ramp.map((h, i) => <span key={i} style={{ background: h }} />)}</span> : null}
                    {s.type === "color" ? <span className="d-swatch d-swatch--sm" style={{ background: v.value }} /> : null} <code>{show(s.type, v.value)}</code>{v.own ? null : <span className="d-small"> по умолчанию</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      ))}
    </table></div>
  );
}

// Настоящий продукт в чужом бренде — проверка на целых экранах, а не на отдельных кнопках
function ProductView({ ids }: { ids: string[] }) {
  const [brand, setBrand] = useState(ids[ids.length - 1]);
  const [key, setKey] = useState(snapshot.screens[0]?.key ?? "");
  const url = screenUrl(key, `embed=1&brand=${brand}&`);
  return (
    <Section title="Целый экран в каждом бренде" note="Живой продукт из репозитория. Он сделан для Merrow: тексты и данные его, King и Alpa здесь только примеряют вид.">
      <div className="d-filterbar">
        <div className="d-seg" role="radiogroup" aria-label="Бренд">{ids.map((id) => <button key={id} type="button" role="radio" aria-checked={brand === id} onClick={() => setBrand(id)}>{brandById[id].name}</button>)}</div>
        <label className="d-filterbar__field">Экран{" "}
          <select className="d-input" value={key} onChange={(e) => setKey(e.target.value)}>{snapshot.screens.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</select>
        </label>
      </div>
      <iframe key={url} className="d-product-frame" src={url} title={`${brandById[brand].name}: экран продукта`} />
    </Section>
  );
}

export function BrandComparePage() {
  const ids = snapshot.brands.map((b) => b.id).sort((a, b) => Number(b === resolved.defaultBrand) - Number(a === resolved.defaultBrand));
  return (
    <article className="d-page d-page--wide">
      <PageHead crumb={<Link to="/brands">Бренды</Link>} title="Бренды рядом" lead={<p>Один и тот же код компонентов. Отличаются только значения, которые бренд положил в свой <code>brand.json</code>.</p>} />
      <div className="d-compare">
        {ids.map((id) => (
          <section key={id} className="d-compare__col">
            <h2><Link to={`/brands/${id}`}>{brandById[id].name}</Link></h2>
            <p className="d-muted">{brandById[id].tagline}</p>
            <BrandSample id={id} />
          </section>
        ))}
      </div>
      <ProductView ids={ids} />
      <Section title="Чем они отличаются" note="Все места, которые бренд может заполнить. Серым — не заполнено, действует значение по умолчанию. Если у бренда две темы, показаны значения светлой.">
        <SlotTable ids={ids} />
      </Section>
    </article>
  );
}
