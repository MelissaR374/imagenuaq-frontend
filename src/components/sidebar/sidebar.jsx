// La barra lateral: las pestañas del modo abierto en secciones que se pliegan, un filtro para ir a
// una pestaña por su nombre (Ctrl K), el contador de avisos sin leer y la persona con su salida.
import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import * as api from "../../api/client.js";
import { API_URL } from "../../config.js";
import { roleName } from "../shared/format.js";
import "./sidebar.css";
import { menuSections, itemVisible, leerOrden, ordenar, descripciones } from "./menu.js";
import { MdChevronRight, MdExpandMore, MdLogout, MdMenu, MdMenuOpen, MdSearch } from "react-icons/md";

/** Si el menú quedó contraído la última vez en este navegador. */
function leerCerrada() {
  try {
    return localStorage.getItem("menuCerrado") === "1";
  } catch {
    return false;
  }
}

/**
 * Las secciones que quedaron plegadas en este navegador. La primera vez, las que el menú marca con
 * `folded`.
 */
function leerPlegadas() {
  const deInicio = menuSections.filter((section) => section.folded).map((section) => section.title);
  try {
    const guardadas = JSON.parse(localStorage.getItem("menuPlegadas"));
    return Array.isArray(guardadas) ? guardadas : deInicio;
  } catch {
    return deInicio;
  }
}

/** Un texto sin acentos y en minúsculas, para que «facturacion» encuentre «Facturación». */
function sinAcentos(texto) {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * `foto` es el object URL de la foto de perfil, o null para mostrar las iniciales. Qué elementos
 * se ven lo decide `itemVisible` con el `role` y los `permisos` de la sesión. `secciones` es el menú
 * del modo abierto.
 */
function Sidebar({ usuario, foto = null, role = "admin", permisos = [], activeItem = "Proyectos", onNavigate, onLogout, refrescoNotificaciones = 0, secciones = menuSections}) {
  
  const [isClosed, setIsClosed] = useState(leerCerrada);
  const [sinLeer, setSinLeer] = useState(0);
  const [orden, setOrden] = useState(leerOrden);
  const [arrastrando, setArrastrando] = useState(null);
  const [plegadas, setPlegadas] = useState(leerPlegadas);
  const [filtro, setFiltro] = useState("");
  const campoFiltro = useRef(null);

  /** Pliega o despliega una sección y lo recuerda en este navegador. */
  function alternarSeccion(titulo) {
    const nuevas = plegadas.includes(titulo)
      ? plegadas.filter((una) => una !== titulo)
      : [...plegadas, titulo];
    setPlegadas(nuevas);
    try {
      localStorage.setItem("menuPlegadas", JSON.stringify(nuevas));
    } catch {
      return;
    }
  }

  /** Abre una pestaña desde el menú y limpia el filtro. */
  function ir(etiqueta) {
    setFiltro("");
    if (onNavigate) onNavigate(etiqueta);
  }

  useEffect(() => {
    function alTeclear(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsClosed(false);
        requestAnimationFrame(() => campoFiltro.current?.focus());
      }
    }
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, []);

  /** Contrae o abre el menú y lo recuerda en este navegador. */
  function alternarCerrada(cerrada) {
    setIsClosed(cerrada);
    try {
      localStorage.setItem("menuCerrado", cerrada ? "1" : "0");
    } catch {
      return;
    }
  }

  /** Mueve la pestaña en `desde` a `hacia` dentro de `visibles` (una sección) y guarda el orden. */
  function mover(visibles, desde, hacia) {
    if (desde < 0 || hacia < 0 || hacia >= visibles.length || desde === hacia) return;
    const etiquetas = visibles.map((item) => item.label);
    const [movida] = etiquetas.splice(desde, 1);
    etiquetas.splice(hacia, 0, movida);
    const nuevo = [...orden.filter((label) => !etiquetas.includes(label)), ...etiquetas];
    setOrden(nuevo);
    try {
      localStorage.setItem("menuOrden", JSON.stringify(nuevo));
    } catch {
      return;
    }
  }

  useEffect(() => {
    let cancelado = false;

    async function actualizarContador() {
      try {
        const respuesta = await api.countUnreadNotifications();

        if (!cancelado) {
          setSinLeer(respuesta.unreadCount ?? 0);
        }
      } catch (error) {
        console.error("No se pudo consultar el contador:", error);
      }
    }

    actualizarContador();

    return () => {
      cancelado = true;
    };
  }, [usuario.id, refrescoNotificaciones]);

  useEffect(() => {
    const token = api.getToken();
    if (!token) return;

    let activo = true;

    const socketUrl = new URL(
      API_URL,
      window.location.origin
    ).origin;

    const socket = io(socketUrl, {
      auth: { token },
      transports: ["websocket"],
      reconnection: true,
    });

    async function actualizarContador() {
      try {
        const respuesta = await api.countUnreadNotifications();

        if (activo) {
          setSinLeer(respuesta.unreadCount ?? 0);
        }
      } catch (error) {
        console.error("No se pudo actualizar el contador:", error);
      }
    }

    socket.on("notification:new", actualizarContador);
    socket.on("connect", actualizarContador);

    return () => {
      activo = false;
      socket.disconnect();
    };
  }, [usuario.id]);

  return (
    <aside className={`sidebar ${isClosed ? "closed" : ""}`}>
      <div className="sidebar-brand">
        <div className="brand-icon">
          <span></span>
        </div>

        <span className="brand-name">IMAGEN UAQ</span>
        <button
          className="sidebar-toggle"
          type="button"
          onClick={() => alternarCerrada(!isClosed)}
          aria-label={isClosed ? "Mostrar el menú" : "Ocultar el menú"}
          aria-expanded={!isClosed}
          title={isClosed ? "Mostrar el menú" : "Ocultar el menú"}
        >
          {isClosed ? <MdMenu /> : <MdMenuOpen />}
        </button>
      </div>
      

      {isClosed ? null : (
        <label className="sidebar-search">
          <MdSearch className="sidebar-search-icon" aria-hidden="true" />
          <input
            ref={campoFiltro}
            type="search"
            value={filtro}
            onChange={(event) => setFiltro(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setFiltro("");
              if (event.key === "Enter") {
                const primera = document.querySelector(".sidebar-menu .sidebar-item");
                if (primera) ir(primera.dataset.label);
              }
            }}
            placeholder="Ir a una pantalla"
            aria-label="Ir a una pantalla por su nombre"
            autoComplete="off"
          />
          <kbd className="sidebar-search-key">Ctrl K</kbd>
        </label>
      )}

      <nav className="sidebar-menu" aria-label="Menú">
        {secciones.map((section, sectionIndex) => {
          const buscado = sinAcentos(filtro.trim());
          const visibleItems = ordenar(
            section.items.filter(
              (item) =>
                itemVisible(item, role, permisos) &&
                (buscado === "" || sinAcentos(item.label).includes(buscado)),
            ),
            orden,
          );
          const etiquetas = visibleItems.map((item) => item.label);

          if (visibleItems.length === 0) {
            return null;
          }

          const plegada =
            section.title !== null &&
            buscado === "" &&
            !isClosed &&
            plegadas.includes(section.title) &&
            !etiquetas.includes(activeItem);

          return (
            <div className="sidebar-section" key={sectionIndex}>
              {section.title && !isClosed ? (
                <button
                  className="sidebar-section-title"
                  type="button"
                  aria-expanded={!plegada}
                  onClick={() => alternarSeccion(section.title)}
                >
                  <span className="sidebar-section-name">{section.title}</span>
                  {plegada ? <span className="sidebar-section-count">{visibleItems.length}</span> : null}
                  {plegada ? (
                    <MdChevronRight className="sidebar-section-chevron" aria-hidden="true" />
                  ) : (
                    <MdExpandMore className="sidebar-section-chevron" aria-hidden="true" />
                  )}
                </button>
              ) : null}

              {plegada ? null : (
                <div className="sidebar-section-items">
                  {visibleItems.map((item, indice) => {
                    const Icon = item.icon;

                    const isActive = activeItem === item.label;

                    return (
                      <button
                        key={item.label}
                        data-label={item.label}
                        className={`sidebar-item ${isActive ? "active" : ""} ${arrastrando === item.label ? "dragging" : ""}`}
                        title={descripciones[item.label] ?? item.label}
                        aria-current={isActive ? "page" : undefined}
                        draggable={buscado === ""}
                        onDragStart={() => setArrastrando(item.label)}
                        onDragEnd={() => setArrastrando(null)}
                        onDragOver={(e) => {
                          if (etiquetas.includes(arrastrando)) e.preventDefault();
                        }}
                        onDrop={() => mover(visibleItems, etiquetas.indexOf(arrastrando), indice)}
                        onKeyDown={(e) => {
                          if (!e.altKey) return;
                          if (e.key === "ArrowUp") mover(visibleItems, indice, indice - 1);
                          if (e.key === "ArrowDown") mover(visibleItems, indice, indice + 1);
                        }}
                        onClick={() => ir(item.label)}
                      >
                        <Icon className="sidebar-item-icon" />

                        <span className="sidebar-item-label">{item.label}</span>

                        {item.label === "Notificaciones" && sinLeer > 0 && (
                          <span
                            className="notification-badge"
                            aria-label={`${sinLeer} notificaciones sin leer`}
                          >
                            {sinLeer > 99 ? "99+" : sinLeer}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {filtro.trim() !== "" &&
        !secciones.some((section) =>
          section.items.some(
            (item) =>
              itemVisible(item, role, permisos) &&
              sinAcentos(item.label).includes(sinAcentos(filtro.trim())),
          ),
        ) ? (
          <p className="sidebar-empty">Ninguna pantalla se llama así.</p>
        ) : null}
      </nav>

      <div className={`sidebar-user ${activeItem === "Mi perfil" ? "active" : ""}`}>
        <button
          className="user-profile"
          type="button"
          title="Mi perfil"
          onClick={() => onNavigate && onNavigate("Mi perfil")}
        >
          <div className="user-avatar">
            {foto ? (
              <img className="user-avatar-image" src={foto} alt="" />
            ) : (
              usuario.fullName ?.trim().split(" ").slice(0, 2).map((parte) => parte[0]).join("").toUpperCase()
            )}
          </div>

          <div className="user-info">
            <span className="user-name" title= {usuario.fullName} >{usuario.fullName}</span>

            <span className="user-role">{roleName(usuario.role)}</span>
          </div>
        </button>

        <button
          className="logout-button"
          type="button"
          onClick={onLogout}
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
        >
          <MdLogout className="logout-icon" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

export default Sidebar;
