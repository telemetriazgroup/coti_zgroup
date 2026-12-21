import React, { useCallback, useEffect, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';

export function ProjectWorkNav() {
  const { projectId } = useParams();
  const { isAdmin, isPlanManager } = useAuth();
  const planManager = isPlanManager();
  const [planCount, setPlanCount] = useState(null);
  const [svgCount, setSvgCount] = useState(null);
  const [htmlCount, setHtmlCount] = useState(null);
  const [quoteCount, setQuoteCount] = useState(null);

  const loadCount = useCallback(() => {
    if (!projectId) return;
    api
      .get(`/api/projects/${projectId}/plans`)
      .then((d) => setPlanCount(typeof d.count === 'number' ? d.count : 0))
      .catch(() => setPlanCount(0));
    api
      .get(`/api/projects/${projectId}/svgs`)
      .then((d) => setSvgCount(typeof d.count === 'number' ? d.count : 0))
      .catch(() => setSvgCount(0));
    if (planManager) return;
    api
      .get(`/api/projects/${projectId}/htmls`)
      .then((d) => setHtmlCount(typeof d.count === 'number' ? d.count : 0))
      .catch(() => setHtmlCount(0));
    api
      .get(`/api/projects/${projectId}/quotes`)
      .then((d) => setQuoteCount(typeof d.count === 'number' ? d.count : 0))
      .catch(() => setQuoteCount(0));
  }, [projectId, planManager]);

  useEffect(() => {
    loadCount();
  }, [loadCount]);

  useEffect(() => {
    const onChange = () => loadCount();
    window.addEventListener('zgroup:plans-changed', onChange);
    window.addEventListener('zgroup:svgs-changed', onChange);
    window.addEventListener('zgroup:htmls-changed', onChange);
    window.addEventListener('zgroup:quotes-changed', onChange);
    return () => {
      window.removeEventListener('zgroup:plans-changed', onChange);
      window.removeEventListener('zgroup:svgs-changed', onChange);
      window.removeEventListener('zgroup:htmls-changed', onChange);
      window.removeEventListener('zgroup:quotes-changed', onChange);
    };
  }, [loadCount]);

  if (!projectId) return null;

  return (
    <nav className="project-work-nav mono" aria-label="Secciones del proyecto">
      {!planManager && (
      <NavLink
        end
        to={`/projects/${projectId}/presupuesto`}
        className={({ isActive }) =>
          'project-work-nav__link' + (isActive ? ' project-work-nav__link--active' : '')
        }
      >
        Presupuesto
      </NavLink>
      )}
      <NavLink
        end
        to={`/projects/${projectId}/planos`}
        className={({ isActive }) =>
          'project-work-nav__link' + (isActive ? ' project-work-nav__link--active' : '')
        }
      >
        Planos
        <span className="project-work-nav__badge" title="Planos (versión actual)">
          {planCount == null ? '…' : planCount}
        </span>
      </NavLink>
      <NavLink
        end
        to={`/projects/${projectId}/svg`}
        className={({ isActive }) =>
          'project-work-nav__link' + (isActive ? ' project-work-nav__link--active' : '')
        }
      >
        SVG
        <span className="project-work-nav__badge" title="Diseños SVG (versión actual)">
          {svgCount == null ? '…' : svgCount}
        </span>
      </NavLink>
      {!planManager && (
      <>
      <NavLink
        end
        to={`/projects/${projectId}/html`}
        className={({ isActive }) =>
          'project-work-nav__link' + (isActive ? ' project-work-nav__link--active' : '')
        }
      >
        HTML
        <span className="project-work-nav__badge" title="HTML (versión actual)">
          {htmlCount == null ? '…' : htmlCount}
        </span>
      </NavLink>
      <NavLink
        end
        to={`/projects/${projectId}/cotizacion`}
        className={({ isActive }) =>
          'project-work-nav__link' + (isActive ? ' project-work-nav__link--active' : '')
        }
      >
        COTIZACION
        <span className="project-work-nav__badge" title="Cotizaciones PDF (versión actual)">
          {quoteCount == null ? '…' : quoteCount}
        </span>
      </NavLink>
      {isAdmin() && (
        <NavLink
          end
          to={`/projects/${projectId}/skill`}
          className={({ isActive }) =>
            'project-work-nav__link' + (isActive ? ' project-work-nav__link--active' : '')
          }
        >
          SKILL
        </NavLink>
      )}
      </>
      )}
    </nav>
  );
}
