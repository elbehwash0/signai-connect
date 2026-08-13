import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const sections = [
  { id: 'what-are-cookies', label: '1. What Are Cookies', icon: 'cookie' },
  { id: 'how-we-use', label: '2. How We Use Cookies', icon: 'analytics' },
  { id: 'types', label: '3. Types of Cookies', icon: 'category' },
  { id: 'managing', label: '4. Managing Cookies', icon: 'settings' },
];

type CookiePrefs = { performance: boolean; functional: boolean };

export default function CookiePolicyPage() {
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState('what-are-cookies');
  const [showModal, setShowModal] = useState(false);
  const [prefs, setPrefs] = useState<CookiePrefs>({ performance: true, functional: true });

  useEffect(() => {
    const observers: IntersectionObserver[] = [];
    sections.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (!el) return;
      const obs = new IntersectionObserver(
        ([entry]) => { if (entry.isIntersecting) setActiveSection(id); },
        { rootMargin: '-30% 0px -60% 0px', threshold: 0 }
      );
      obs.observe(el);
      observers.push(obs);
    });
    return () => observers.forEach(o => o.disconnect());
  }, []);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: '#11131b', color: '#e1e2ed', fontFamily: 'Lexend, sans-serif' }}>
      {/* TopNavBar */}
      <nav className="fixed top-0 w-full z-50 border-b border-white/[0.06] shadow-sm" style={{ backgroundColor: 'rgba(2,8,23,0.8)', backdropFilter: 'blur(12px)' }}>
        <div className="flex justify-between items-center px-6 h-16 w-full mx-auto" style={{ maxWidth: '1280px' }}>
          <div className="text-xl font-bold tracking-tight text-slate-100 cursor-pointer" onClick={() => navigate('/')}>
            Arabic SignAI
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate('/contact')}
              className="flex items-center gap-2 text-slate-100 hover:text-blue-400 transition-colors active:scale-95 duration-200 text-sm font-semibold"
            >
              Support
            </button>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-grow pt-24 pb-20 px-6 mx-auto w-full flex flex-col lg:flex-row gap-6" style={{ maxWidth: '1280px' }}>
        {/* Sidebar */}
        <aside
          className="hidden lg:flex flex-col gap-4 p-6 sticky rounded-lg border-r border-white/[0.06] text-sm shrink-0"
          style={{ top: '5rem', height: 'calc(100vh - 5rem)', width: '16rem', backgroundColor: 'rgba(15,23,42,0.5)', backdropFilter: 'blur(12px)' }}>
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100 mb-1">Table of Contents</h3>
            <p className="text-xs text-[#8888A0]">Legal Documentation</p>
          </div>
          <nav className="flex flex-col gap-2">
            {sections.map(({ id, label, icon }) => {
              const isActive = activeSection === id;
              return (
                <button key={id} onClick={() => scrollTo(id)}
                  className="flex items-center gap-3 pl-4 py-2 transition-all text-left rounded-r-md"
                  style={{
                    color: isActive ? '#3b82f6' : '#94a3b8',
                    fontWeight: isActive ? '600' : '400',
                    borderLeft: isActive ? '2px solid #3b82f6' : '2px solid transparent',
                    backgroundColor: isActive ? 'rgba(30,41,59,0.3)' : 'transparent',
                  }}
                  onMouseEnter={e => { if (!isActive) { e.currentTarget.style.color = '#e2e8f0'; e.currentTarget.style.backgroundColor = 'rgba(30,41,59,0.5)'; } }}
                  onMouseLeave={e => { if (!isActive) { e.currentTarget.style.color = '#94a3b8'; e.currentTarget.style.backgroundColor = 'transparent'; } }}>
                  <span className="material-symbols-outlined text-[20px]">{icon}</span>
                  {label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Article */}
        <article className="flex-1 max-w-3xl">
          <header className="mb-10">
            <h1 className="text-4xl font-black text-slate-100 mb-4" style={{ letterSpacing: '-0.02em' }}>Cookie Policy</h1>
            <p className="text-base text-[#8888A0]">Last Updated: April 2026</p>
          </header>

          <div className="space-y-12">
            {/* Section 1 */}
            <section id="what-are-cookies" className="scroll-mt-24">
              <h2 className="text-2xl font-bold text-slate-100 mb-6 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#b2c5ff' }}>cookie</span>
                1. What Are Cookies
              </h2>
              <div className="rounded-xl p-6 border" style={{ backgroundColor: '#272a32', borderColor: 'rgba(66,70,84,0.5)' }}>
                <p className="text-lg text-[#8888A0] leading-relaxed">
                  Cookies are small text files that are placed on your device when you visit our SignAI Velocity platform. They help us provide a seamless, high-performance learning experience by remembering your preferences, analyzing site traffic, and ensuring the platform functions correctly during your cognitive and linguistic mastery sessions.
                </p>
              </div>
            </section>

            {/* Section 2 */}
            <section id="how-we-use" className="scroll-mt-24">
              <h2 className="text-2xl font-bold text-slate-100 mb-6 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#b2c5ff' }}>analytics</span>
                2. How We Use Cookies
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { title: 'Performance & Analytics', color: '#b2c5ff', desc: 'We monitor how you interact with our educational modules to optimize loading speeds and improve the overall structure of the learning pathways.' },
                  { title: 'User Preferences', color: '#43f575', desc: "Cookies store your dark mode settings, language selections, and progress indicators so you don't have to reconfigure them every session." },
                ].map(c => (
                  <div key={c.title} className="p-6 rounded-xl border transition-colors duration-300" style={{ backgroundColor: '#1d1f27', borderColor: 'rgba(66,70,84,0.3)' }}
                    onMouseEnter={e => ((e.currentTarget as HTMLDivElement).style.borderColor = 'rgba(178,197,255,0.5)')}
                    onMouseLeave={e => ((e.currentTarget as HTMLDivElement).style.borderColor = 'rgba(66,70,84,0.3)')}>
                    <h3 className="text-sm font-semibold mb-3" style={{ color: c.color }}>{c.title}</h3>
                    <p className="text-base text-[#8888A0]">{c.desc}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Section 3 */}
            <section id="types" className="scroll-mt-24">
              <h2 className="text-2xl font-bold text-slate-100 mb-6 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#b2c5ff' }}>category</span>
                3. Types of Cookies
              </h2>
              <div className="space-y-4">
                {[
                  { icon: 'shield', label: 'Strictly Necessary Cookies', desc: 'Essential for the core functionality of SignAI Velocity. The platform cannot function properly without these.' },
                  { icon: 'speed', label: 'Performance Cookies', desc: 'Help us understand how visitors interact with the platform by collecting and reporting information anonymously.' },
                  { icon: 'tune', label: 'Functional Cookies', desc: 'Enable the platform to provide enhanced functionality and personalization based on your interactions.' },
                ].map(item => (
                  <div key={item.label} className="flex items-start gap-4 p-4 rounded-lg border" style={{ backgroundColor: '#191b23', borderColor: '#32343d' }}>
                    <span className="material-symbols-outlined mt-1" style={{ color: '#d0bcff' }}>{item.icon}</span>
                    <div>
                      <h4 className="text-sm font-semibold text-slate-100 mb-1">{item.label}</h4>
                      <p className="text-base text-[#8888A0]">{item.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Section 4 */}
            <section id="managing" className="scroll-mt-24">
              <h2 className="text-2xl font-bold text-slate-100 mb-6 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#b2c5ff' }}>settings</span>
                4. Managing Cookies
              </h2>
              <div className="rounded-xl p-6 border" style={{ backgroundColor: '#272a32', borderColor: 'rgba(66,70,84,0.5)' }}>
                <p className="text-base text-[#8888A0] mb-6">
                  You can manage your cookie preferences below. Please note that disabling strictly necessary cookies may impact the performance and functionality of your learning sessions.
                </p>

                <div className="mb-6 p-4 rounded-lg bg-[#0d0d14] border border-[#32343d]">
                  <p className="text-sm font-semibold text-slate-100 mb-2">Browser Cookie Settings</p>
                  <p className="text-sm text-[#8888A0] mb-3">You can also block or delete cookies directly via your web browser settings:</p>
                  <div className="flex flex-wrap gap-4 text-xs font-semibold text-[#b2c5ff]">
                    <a href="https://support.google.com/chrome/answer/95647" target="_blank" rel="noopener noreferrer" className="hover:underline">Google Chrome</a>
                    <a href="https://support.apple.com/guide/safari/sfri11471/mac" target="_blank" rel="noopener noreferrer" className="hover:underline">Safari</a>
                    <a href="https://support.mozilla.org/en-US/kb/enhanced-tracking-protection-firefox-desktop" target="_blank" rel="noopener noreferrer" className="hover:underline">Firefox</a>
                    <a href="https://support.microsoft.com/en-us/microsoft-edge/delete-and-manage-cookies-in-microsoft-edge-168dab11-0753-043d-7c16-ede5947fc64d" target="_blank" rel="noopener noreferrer" className="hover:underline">Microsoft Edge</a>
                  </div>
                </div>

                <div className="flex gap-4">
                  <button
                    onClick={() => setShowModal(true)}
                    className="text-sm font-semibold py-2 px-6 rounded-lg transition-all active:scale-95 text-white"
                    style={{ backgroundColor: '#2b6cee' }}
                    onMouseEnter={e => ((e.currentTarget as HTMLButtonElement).style.boxShadow = '0 0 15px rgba(43,108,238,0.3)')}
                    onMouseLeave={e => ((e.currentTarget as HTMLButtonElement).style.boxShadow = '')}>
                    Cookie Settings
                  </button>
                </div>
              </div>
            </section>
          </div>
        </article>
      </main>

      {/* Cookie Settings Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ backgroundColor: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)' }}>
          <div className="rounded-2xl p-8 border shadow-2xl w-full mx-4" style={{ backgroundColor: '#1d1f27', borderColor: '#424654', maxWidth: '420px' }}>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xl font-bold text-slate-100">Cookie Settings</h2>
              <button onClick={() => setShowModal(false)} className="text-[#8888A0] hover:text-[#F0F0F8] transition-colors">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <p className="text-sm text-[#8888A0] mb-6">Manage which cookies you allow SignAI Velocity to use.</p>

            {/* Strictly Necessary – always on */}
            <div className="flex items-center justify-between py-3 border-b border-slate-700">
              <div>
                <p className="text-sm font-semibold text-slate-100">Strictly Necessary</p>
                <p className="text-xs text-[#8888A0]">Required for the site to function.</p>
              </div>
              <span className="text-xs italic text-slate-500">Always on</span>
            </div>

            {/* Performance toggle */}
            <div className="flex items-center justify-between py-3 border-b border-slate-700">
              <div>
                <p className="text-sm font-semibold text-slate-100">Performance</p>
                <p className="text-xs text-[#8888A0]">Help us improve our platform.</p>
              </div>
              <button
                onClick={() => setPrefs(p => ({ ...p, performance: !p.performance }))}
                className="w-11 h-6 rounded-full flex items-center px-1 transition-colors duration-200 relative"
                style={{ backgroundColor: prefs.performance ? '#2b6cee' : '#374151' }}>
                <span
                  className="w-4 h-4 bg-white rounded-full shadow transition-transform duration-200"
                  style={{ transform: prefs.performance ? 'translateX(20px)' : 'translateX(0)' }} />
              </button>
            </div>

            {/* Functional toggle */}
            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-sm font-semibold text-slate-100">Functional</p>
                <p className="text-xs text-[#8888A0]">Remember your preferences.</p>
              </div>
              <button
                onClick={() => setPrefs(p => ({ ...p, functional: !p.functional }))}
                className="w-11 h-6 rounded-full flex items-center px-1 transition-colors duration-200 relative"
                style={{ backgroundColor: prefs.functional ? '#2b6cee' : '#374151' }}>
                <span
                  className="w-4 h-4 bg-white rounded-full shadow transition-transform duration-200"
                  style={{ transform: prefs.functional ? 'translateX(20px)' : 'translateX(0)' }} />
              </button>
            </div>

            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowModal(false)}
                className="flex-1 py-2 rounded-lg text-sm font-semibold transition-colors"
                style={{ backgroundColor: '#272a32', color: '#e1e2ed', border: '1px solid #424654' }}>
                Cancel
              </button>
              <button onClick={() => setShowModal(false)}
                className="flex-1 py-2 rounded-lg text-sm font-semibold text-white transition-colors"
                style={{ backgroundColor: '#2b6cee' }}>
                Save Preferences
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="w-full border-t border-white/[0.06] mt-20" style={{ backgroundColor: '#020817' }}>
        <div className="mx-auto py-12 px-6 flex flex-col md:flex-row justify-between items-center gap-6" style={{ maxWidth: '1280px' }}>
          <div className="text-lg font-black text-slate-200 cursor-pointer" onClick={() => navigate('/')}>Arabic SignAI&nbsp;</div>
          <div className="flex flex-wrap justify-center gap-6 text-xs">
            <button onClick={() => navigate('/privacy-policy')} className="text-slate-500 hover:text-slate-300 transition-colors">Privacy</button>
            <button onClick={() => navigate('/terms-of-service')} className="text-slate-500 hover:text-slate-300 transition-colors">Terms</button>
            <span className="text-blue-600 font-semibold">Cookies</span>
            <button onClick={() => navigate('/accessibility')} className="text-slate-500 hover:text-slate-300 transition-colors">Accessibility</button>
          </div>
          <div className="text-xs text-slate-500 text-center md:text-right">© 2026 SignAI Velocity. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
}
