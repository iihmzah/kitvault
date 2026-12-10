import { useEffect, useState } from 'react';
import { http } from '../../api/http.js';
import { dateTime } from '../../utils/format.js';

/**
 * Turns stored email HTML into plain text + a list of links WITHOUT rendering it as HTML
 * (no dangerouslySetInnerHTML). DOMParser builds an inert document: scripts in it never run
 * and nothing is attached to our page. Only https: links are offered as clickable links.
 */
function readEmail(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const links = [...doc.querySelectorAll('a[href]')]
    .map((a) => a.getAttribute('href'))
    .filter((href) => {
      try {
        return new URL(href).protocol === 'https:';
      } catch {
        return false;
      }
    });
  doc.querySelectorAll('p, tr, br').forEach((el) => el.append('\n'));
  return { text: doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim(), links };
}

export default function Outbox() {
  const [data, setData] = useState(null);
  useEffect(() => {
    http.get('/api/admin/outbox?limit=50').then(setData).catch(() => setData({ items: [] }));
  }, []);

  return (
    <>
      <h1 className="display">Mail outbox</h1>
      <p className="muted">Development mail: messages are stored here instead of being sent.</p>
      {!data ? <p className="loading">Loading…</p> : data.items.length === 0 ? <p>No messages yet.</p> : (
        <ul className="outbox">
          {data.items.map((m) => {
            const { text, links } = readEmail(m.bodyHtml);
            return (
              <li key={m.id} className="panel outbox__mail">
                <p className="outbox__meta"><strong>{m.subject}</strong><br />To {m.to}, {dateTime(m.createdAt)}</p>
                <p className="outbox__text">{text}</p>
                {links.map((href) => (
                  <a key={href} href={href} className="outbox__link" rel="noreferrer">{href}</a>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
