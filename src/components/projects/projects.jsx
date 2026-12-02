// The project board (RF-PRY-02). The most urgent first: there is no order of arrival here, a
// person sets the urgency (RF-FLW-08).
//
// The tabs are the project's state and not one more filter, because they are exclusive and each
// carries its own rule. Beside them, "Mis proyectos" or "Todos": by default only what is mine,
// which is a project I created or one where I am responsible for a stage (`mine` on the server,
// which also marks every row). The counts follow that switch, so they cannot say one thing while
// the list says another.
//
// The "Dónde va" column names the open stages instead of counting them: "Diseño gráfico ·
// Propuesta" is something somebody can act on, a 2 is not. A project with no open stage whose
// status does not say it is finished is work nobody closed, and it carries the amber line.
//
// A project opens full screen, over the list and over the sidebar: it carries a live process with
// many parts, and in place under its row it was cut short.
import { useEffect, useState } from "react";

import * as api from "../../api/client.js";
import { dayDate, timeLeft } from "../shared/format.js";
import UrgencyTag from "../shared/urgencyTag.jsx";
import { vocabularyOf } from "../shared/vocabulary.js";
import ProjectDetail from "./projectDetail.jsx";
import ProjectForm from "./projectForm.jsx";
import "./projects.css";

const PER_PAGE = 20;

/** A project's states, each with the rule that defines it in one sentence. */
const TABS = [
  {
    key: "open",
    label: "Abiertos",
    rule: "Trabajo en curso.",
  },
  {
    key: "closed",
    label: "Cerrados",
    rule: "Ya se concluyeron.",
  },
  {
    key: "archived",
    label: "Archivados",
    rule: "Guardados fuera de la vista; no dicen nada del trabajo.",
  },
  { key: "all", label: "Todos", rule: "Todo lo que existe." },
];

const NO_FILTERS = {
  q: "",
  areaId: "",
  statusId: "",
  hasCost: "",
  fieldKey: "",
  fieldValue: "",
  sort: "priority",
};

/** The due date as the time until it, with the date itself underneath. A closed project shows only the date. */
function DueDate({ dueOn, closed }) {
  if (dueOn === null || dueOn === undefined) {
    return <span className="projects-none">Sin fecha</span>;
  }
  if (closed) {
    return <span className="projects-due-date">{dayDate(dueOn)}</span>;
  }

  const left = timeLeft(dueOn);
  let className = "projects-due-note";
  if (left.late) className = "projects-due-note is-late";
  else if (left.today) className = "projects-due-note is-today";

  return (
    <>
      <span className={className}>{left.text}</span>
      <span className="projects-due-date">{dayDate(dueOn)}</span>
    </>
  );
}

/** Where it is: every open stage by its area and title, amber when it waits on a third party. */
function WhereItIs({ project }) {
  if (project.openStages.length === 0) {
    if (project.closedAt !== null || project.archivedAt !== null) {
      return <span className="projects-none">Nada abierto</span>;
    }
    return <span className="projects-stale">Sin etapas abiertas</span>;
  }

  return (
    <ul className="projects-stages">
      {project.openStages.map((stage) => (
        <li
          className={
            stage.status === "waiting_external" ? "projects-stage is-waiting" : "projects-stage"
          }
          key={stage.id}
        >
          <span className="projects-stage-area">{stage.areaName}</span>
          {stage.title}
          {stage.status === "waiting_external" ? " · en espera" : ""}
        </li>
      ))}
    </ul>
  );
}

function ProjectRow({ project, onOpen }) {
  let myPart = null;
  if (project.mineResponsible) {
    myPart = <span className="projects-mine">Eres responsable</span>;
  } else if (project.mineCreated) {
    myPart = <span className="projects-mine">Lo creaste</span>;
  }

  const unclosed =
    project.openStages.length === 0 &&
    project.closedAt === null &&
    project.archivedAt === null;

  return (
    <tr
      className={unclosed ? "projects-row is-stale" : "projects-row"}
      onClick={() => onOpen(project)}
    >
      <td className="projects-cell-main">
        <span className="projects-key">{project.key}</span>
        <span className="projects-row-title">{project.title}</span>
        {myPart}
      </td>
      <td>
        {project.requester === null || project.requester === "" ? (
          <span className="projects-none">Sin dato</span>
        ) : (
          project.requester
        )}
      </td>
      <td>
        <WhereItIs project={project} />
      </td>
      <td>{project.statusLabel}</td>
      <td className="projects-due">
        <DueDate
          dueOn={project.dueOn}
          closed={project.closedAt !== null || project.archivedAt !== null}
        />
        {project.inClosure ? <span className="projects-closure">En ventana de cierre</span> : null}
      </td>
      <td><UrgencyTag priority={project.priority} /></td>
    </tr>
  );
}

/**
 * @param {{ user: object, permissions?: string[], openId?: number|null, openStageId?: number|null }} props
 *   `openId` opens that project on arrival, as when «Mis tareas» sends someone to one, and
 *   `openStageId` selects that stage in it, as when a notification does.
 */
function Projects({ user, permissions = [], openId = null, initialTab = "stages", openStageId = null }) {
  const [projects, setProjects] = useState([]);
  const [areas, setAreas] = useState([]);
  const [statuses, setStatuses] = useState([]);
  const [vocabulary, setVocabulary] = useState(new Map());
  const [tab, setTab] = useState("open");
  const [onlyMine, setOnlyMine] = useState(true);
  const [counts, setCounts] = useState({});
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [opened, setOpened] = useState(openId === null ? null : { id: openId });
  const [capturing, setCapturing] = useState(false);
  const [version, setVersion] = useState(0);

  const activeTab = TABS.find((one) => one.key === tab) ?? TABS[0];

  const filterSignature = JSON.stringify({
    q: filters.q,
    areaId: filters.areaId,
    statusId: filters.statusId,
    hasCost: filters.hasCost,
    fieldKey: filters.fieldKey,
    fieldValue: filters.fieldKey === "" ? "" : filters.fieldValue,
    mine: onlyMine ? "true" : "",
  });

  useEffect(() => {
    let cancelled = false;

    async function loadCatalogs() {
      try {
        const [areaList, statusList, keyList] = await Promise.all([
          api.listAreas(),
          api.listStatuses(),
          api.listFieldKeys(),
        ]);
        if (cancelled) {
          return;
        }
        setAreas(areaList.areas);
        setStatuses(statusList.statuses);
        setVocabulary(vocabularyOf(keyList.fieldKeys));
      } catch (failure) {
        if (!cancelled) {
          setError(failure.message);
        }
      }
    }

    loadCatalogs();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadProjects() {
      setLoading(true);
      try {
        const response = await api.listProjects({
          ...JSON.parse(filterSignature),
          state: tab,
          sort: filters.sort,
          limit: PER_PAGE,
          offset: page * PER_PAGE,
        });
        if (!cancelled) {
          setProjects(response.projects);
          setTotal(response.total);
        }
      } catch (failure) {
        if (!cancelled) {
          setError(failure.message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadProjects();
    return () => {
      cancelled = true;
    };
  }, [filterSignature, filters.sort, tab, version, page]);

  useEffect(() => {
    let cancelled = false;

    async function loadCounts() {
      const base = JSON.parse(filterSignature);
      try {
        const responses = await Promise.all(
          TABS.map((one) => api.listProjects({ ...base, state: one.key, limit: 1 })),
        );
        if (cancelled) {
          return;
        }
        const fresh = {};
        TABS.forEach((one, index) => {
          fresh[one.key] = responses[index].total;
        });
        setCounts(fresh);
      } catch (failure) {
        if (!cancelled) {
          setError(failure.message);
        }
      }
    }

    loadCounts();
    return () => {
      cancelled = true;
    };
  }, [filterSignature, version]);

  function changeFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(0);
  }

  function changeTab(key) {
    setTab(key);
    setPage(0);
  }

  function changeScope(mine) {
    setOnlyMine(mine);
    setPage(0);
  }

  function clearFilters() {
    setFilters(NO_FILTERS);
    setPage(0);
  }

  function reload() {
    setVersion((current) => current + 1);
  }

  function finishCapture(project) {
    setCapturing(false);
    reload();
    setOpened(project);
  }

  /** Step to the neighbour in the list without closing: the ‹ › in the project's bar. */
  function moveTo(offset) {
    const index = projects.findIndex((one) => one.id === opened.id);
    const target = projects[index + offset];
    if (target !== undefined) {
      setOpened(target);
    }
  }

  const filtered =
    filters.q !== "" ||
    filters.areaId !== "" ||
    filters.statusId !== "" ||
    filters.hasCost !== "" ||
    filters.fieldKey !== "";

  const first = total === 0 ? 0 : page * PER_PAGE + 1;
  const last = page * PER_PAGE + projects.length;
  const openIndex = opened === null ? -1 : projects.findIndex((one) => one.id === opened.id);

  if (opened !== null) {
    return (
      <ProjectDetail
        project={opened}
        initialTab={initialTab}
        openStageId={openStageId}
        areas={areas}
        statuses={statuses}
        vocabulary={vocabulary}
        user={user}
        permissions={permissions}
        place={openIndex === -1 ? null : { position: openIndex + 1, total: projects.length }}
        onPrevious={openIndex > 0 ? () => moveTo(-1) : null}
        onNext={
          openIndex !== -1 && openIndex < projects.length - 1 ? () => moveTo(1) : null
        }
        onClose={() => {
          setOpened(null);
          reload();
        }}
        onChanged={reload}
        key={opened.id}
      />
    );
  }

  return (
    <section className="projects">
      {error !== null ? <p className="projects-error">{error}</p> : null}

      <div className="projects-bar">
        <div className="projects-tabs">
          {TABS.map((one) => (
            <button
              className={one.key === tab ? "projects-tab is-active" : "projects-tab"}
              type="button"
              onClick={() => changeTab(one.key)}
              key={one.key}
            >
              {one.label}
              {counts[one.key] === undefined ? null : (
                <span className="projects-tab-count">{counts[one.key]}</span>
              )}
            </button>
          ))}

          <div className="projects-scope">
            <button
              className={onlyMine ? "projects-scope-btn is-on" : "projects-scope-btn"}
              type="button"
              onClick={() => changeScope(true)}
            >
              Mis proyectos
            </button>
            <button
              className={onlyMine ? "projects-scope-btn" : "projects-scope-btn is-on"}
              type="button"
              onClick={() => changeScope(false)}
            >
              Todos
            </button>
          </div>
        </div>

        {permissions.includes("project.write") ? (
          <button
            className="projects-btn projects-btn-primary"
            type="button"
            onClick={() => setCapturing(true)}
          >
            Nuevo proyecto
          </button>
        ) : null}
      </div>

      <p className="projects-rule">
        {activeTab.rule}
        {onlyMine ? " Solo los que creaste o en los que eres responsable de una etapa." : ""}
      </p>

      <div className="projects-filters">
        <div className="projects-search">
          <input
            value={filters.q}
            onChange={(event) => changeFilter("q", event.target.value)}
            placeholder="Ej: llave o título"
            aria-label="Buscar"
          />
        </div>

        <select
          value={filters.areaId}
          onChange={(event) => changeFilter("areaId", event.target.value)}
          aria-label="Con etapa en un área"
        >
          <option value="">Con etapa en cualquier área</option>
          {areas.map((area) => (
            <option value={area.id} key={area.id}>
              Con etapa en {area.name}
            </option>
          ))}
        </select>

        <select
          value={filters.statusId}
          onChange={(event) => changeFilter("statusId", event.target.value)}
          aria-label="Estatus"
        >
          <option value="">Todos los estatus</option>
          {statuses.map((one) => (
            <option value={one.id} key={one.id}>
              {one.label}
            </option>
          ))}
        </select>

        <select
          value={filters.sort}
          onChange={(event) => changeFilter("sort", event.target.value)}
          aria-label="Orden"
        >
          <option value="priority">Por urgencia</option>
          <option value="due">Por fecha de entrega</option>
        </select>

        <button
          className={filters.hasCost === "true" ? "projects-chip is-on" : "projects-chip"}
          type="button"
          onClick={() => changeFilter("hasCost", filters.hasCost === "true" ? "" : "true")}
        >
          Con costo
        </button>

        <select
          value={filters.fieldKey}
          onChange={(event) => changeFilter("fieldKey", event.target.value)}
          aria-label="Buscar por un dato"
        >
          <option value="">Buscar por un dato…</option>
          {[...vocabulary.entries()].map(([key, field]) => (
            <option value={key} key={key}>
              {field.name}
            </option>
          ))}
        </select>

        {filters.fieldKey === "" ? null : (
          <input
            className="projects-field-value"
            value={filters.fieldValue}
            onChange={(event) => changeFilter("fieldValue", event.target.value)}
            placeholder={`Valor de ${vocabulary.get(filters.fieldKey)?.name ?? filters.fieldKey}`}
          />
        )}

        {filtered ? (
          <button className="projects-clear" type="button" onClick={clearFilters}>
            Quitar filtros
          </button>
        ) : null}
      </div>

      <div className="projects-table-wrap">
        <table className="projects-table">
          <thead>
            <tr>
              <th>Proyecto</th>
              <th>Solicitante</th>
              <th>Dónde va</th>
              <th>Estatus</th>
              <th>Entrega</th>
              <th>Urgencia</th>
            </tr>
          </thead>
          <tbody>
            {capturing ? (
              <tr className="projects-expanded">
                <td colSpan={6}>
                  <ProjectForm
                    onCreated={finishCapture}
                    onCancel={() => setCapturing(false)}
                  />
                </td>
              </tr>
            ) : null}

            {projects.map((project) => (
              <ProjectRow project={project} onOpen={setOpened} key={project.id} />
            ))}

            {!loading && projects.length === 0 && !capturing ? (
              <tr>
                <td colSpan={6}>
                  <p className="projects-empty">
                    {onlyMine && !filtered
                      ? "No hay proyectos tuyos aquí."
                      : "Ningún proyecto coincide con lo que está filtrado."}
                    {onlyMine ? (
                      <button
                        className="projects-clear"
                        type="button"
                        onClick={() => changeScope(false)}
                      >
                        Ver todos
                      </button>
                    ) : null}
                  </p>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {total > PER_PAGE ? (
        <div className="projects-pages">
          <p className="projects-range">
            {first}–{last} de {total}
          </p>
          <div className="projects-page-actions">
            <button
              className="projects-btn"
              type="button"
              onClick={() => setPage(page - 1)}
              disabled={page === 0 || loading}
            >
              Anteriores
            </button>
            <button
              className="projects-btn"
              type="button"
              onClick={() => setPage(page + 1)}
              disabled={last >= total || loading}
            >
              Siguientes
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default Projects;
