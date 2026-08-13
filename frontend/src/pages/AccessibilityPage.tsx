import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const sections = [
  { id: 'commitment', label: 'Our Commitment', icon: 'handshake' },
  { id: 'standards', label: 'Accessibility Standards', icon: 'rule' },
  { id: 'features', label: 'Key Features', icon: 'featured_play_list' },
  { id: 'feedback', label: 'Feedback', icon: 'forum' },
];

export default function AccessibilityPage() {
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState('commitment');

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
      <header
        className="fixed top-0 w-full z-50 border-b border-white/[0.06] shadow-sm"
        style={{ backgroundColor: 'rgba(2,8,23,0.8)', backdropFilter: 'blur(12px)' }}>
        <div className="flex justify-between items-center px-6 h-16 w-full mx-auto" style={{ maxWidth: '1280px' }}>
          <div className="text-xl font-bold tracking-tight text-slate-100 cursor-pointer" onClick={() => navigate('/')}>
            Arabic SignAI&nbsp;
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate('/contact')}
              className="flex items-center gap-2 text-slate-100 hover:text-blue-400 transition-colors active:scale-95 duration-200 text-sm font-semibold">
              Support
            </button>
          </div>
        </div>
      </header>

      <main className="flex-grow pt-24 pb-20 w-full mx-auto px-6 flex flex-col lg:flex-row gap-10" style={{ maxWidth: '1280px' }}>
        {/* Sidebar */}
        <aside
          className="sticky hidden lg:flex flex-col gap-4 p-6 rounded-lg border-r border-white/[0.06] shrink-0"
          style={{ top: '6rem', height: 'calc(100vh - 6rem)', width: '16rem', backgroundColor: 'rgba(15,23,42,0.5)', backdropFilter: 'blur(12px)' }}>
          <div>
            <h2 className="text-sm font-semibold text-slate-100 mb-1">Table of Contents</h2>
            <p className="text-xs text-[#8888A0] mb-4">Legal Documentation</p>
          </div>
          <nav className="flex flex-col gap-2 text-sm">
            {sections.map(({ id, label, icon }) => {
              const isActive = activeSection === id;
              return (
                <button key={id} onClick={() => scrollTo(id)}
                  className="flex items-center gap-2 pl-4 py-2 rounded transition-all text-left"
                  style={{
                    color: isActive ? '#3b82f6' : '#94a3b8',
                    fontWeight: isActive ? '600' : '400',
                    borderLeft: isActive ? '2px solid #3b82f6' : '2px solid transparent',
                    backgroundColor: isActive ? 'rgba(30,41,59,0.3)' : 'transparent',
                  }}
                  onMouseEnter={e => { if (!isActive) { e.currentTarget.style.color = '#e2e8f0'; e.currentTarget.style.backgroundColor = 'rgba(30,41,59,0.5)'; } }}
                  onMouseLeave={e => { if (!isActive) { e.currentTarget.style.color = '#94a3b8'; e.currentTarget.style.backgroundColor = 'transparent'; } }}>
                  <span className="material-symbols-outlined text-lg">{icon}</span>
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Content */}
        <div className="flex-1 w-full max-w-4xl">
          <div className="mb-12">
            <h1 className="text-4xl font-black text-slate-100 mb-2" style={{ letterSpacing: '-0.02em' }}>Accessibility Statement</h1>
            <p className="text-lg text-[#8888A0]">Last Updated: April 2026</p>
          </div>

          <div className="space-y-12">
            {/* Our Commitment */}
            <section id="commitment" className="rounded-xl p-6 border border-white/[0.06] shadow-sm relative overflow-hidden" style={{ backgroundColor: '#272a32' }}>
              <div className="absolute top-0 right-0 w-64 h-64 rounded-full pointer-events-none -mr-20 -mt-20"
                style={{ background: 'rgba(178,197,255,0.05)', filter: 'blur(40px)' }} />
              <h2 className="text-2xl font-bold text-slate-100 mb-4 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#b2c5ff' }}>handshake</span>
                Our Commitment
              </h2>
              <p className="text-base text-[#8888A0] mb-4 leading-relaxed">
                SignAI Velocity is dedicated to ensuring that our educational platform is accessible to everyone, regardless of ability or technology. We believe in providing an inclusive learning environment, specifically tailored for users of Arabic Sign Language (ArSL) and those with diverse cognitive or physical needs.
              </p>
              <p className="text-base text-[#8888A0] leading-relaxed">
                Our team continually works to improve the user experience for everyone, applying the relevant accessibility standards to our corporate modern, glassmorphic interface to ensure maximum contrast and readability without compromising our high-performance aesthetic.
              </p>
            </section>

            {/* Standards */}
            <section id="standards" className="rounded-xl p-6 border border-white/[0.06] shadow-sm" style={{ backgroundColor: '#272a32' }}>
              <h2 className="text-2xl font-bold text-slate-100 mb-4 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#43f575' }}>rule</span>
                Accessibility Standards
              </h2>
              <p className="text-base text-[#8888A0] mb-6 leading-relaxed">
                We strive to adhere to the Web Content Accessibility Guidelines (WCAG) 2.2 Level AA standards. These guidelines explain how to make web content more accessible for people with disabilities and more user-friendly for everyone.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {[
                  { icon: 'contrast', color: '#d0bcff', label: 'High Contrast Typography', desc: 'We utilize the Lexend typeface designed specifically to improve reading proficiency, paired with maximum contrast color tokens (e.g., #e1e2ed on #11131b) to reduce cognitive load and visual strain.' },
                  { icon: 'keyboard_tab', color: '#01d85c', label: 'Keyboard Navigation', desc: 'All interactive elements, including our complex data visualizations and bento grid layouts, are fully navigable via keyboard, ensuring smooth progression through learning modules.' },
                ].map(item => (
                  <div key={item.label} className="p-6 rounded-lg border border-white/[0.06] transition-colors" style={{ backgroundColor: '#1d1f27' }}
                    onMouseEnter={e => ((e.currentTarget as HTMLDivElement).style.borderColor = 'rgba(178,197,255,0.5)')}
                    onMouseLeave={e => ((e.currentTarget as HTMLDivElement).style.borderColor = '')}>
                    <span className="material-symbols-outlined mb-3 text-3xl block" style={{ color: item.color }}>{item.icon}</span>
                    <h3 className="text-sm font-semibold text-slate-100 mb-2">{item.label}</h3>
                    <p className="text-base text-[#8888A0]">{item.desc}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Key Features */}
            <section id="features" className="rounded-xl p-6 border border-white/[0.06] shadow-sm" style={{ backgroundColor: '#272a32' }}>
              <h2 className="text-2xl font-bold text-slate-100 mb-6 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#8454ee' }}>featured_play_list</span>
                Key Features for Sign Language Users
              </h2>
              <ul className="space-y-4">
                {[
                  { icon: 'closed_caption', color: '#b2c5ff', bg: 'rgba(178,197,255,0.1)', label: 'Native ArSL Integration', desc: 'Core navigation and transactional flows feature optional Arabic Sign Language video overlays, replacing text-heavy instructions with clear visual guidance.' },
                  { icon: 'motion_sensor_active', color: '#43f575', bg: 'rgba(67,245,117,0.1)', label: 'Reduced Motion Modes', desc: 'While our platform features glassmorphic depth, users can disable backdrop blurs and complex transitions to minimize vestibular triggers.' },
                  { icon: 'touch_app', color: '#d0bcff', bg: 'rgba(208,188,255,0.1)', label: 'Expanded Touch Targets', desc: 'All primary actions (buttons, cards) adhere to a minimum 44x44px touch target size, utilizing our base-4 unit system for predictable interaction zones.' },
                ].map(item => (
                  <li key={item.label} className="flex gap-4 items-start p-4 rounded-lg border border-white/[0.06]" style={{ backgroundColor: '#1d1f27' }}>
                    <div className="p-2 rounded-full mt-1" style={{ backgroundColor: item.bg }}>
                      <span className="material-symbols-outlined" style={{ color: item.color }}>{item.icon}</span>
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-slate-100 mb-1">{item.label}</h4>
                      <p className="text-base text-[#8888A0]">{item.desc}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {/* Feedback */}
            <section id="feedback" className="rounded-xl p-6 border border-white/[0.06] shadow-sm" style={{ backgroundColor: '#272a32' }}>
              <h2 className="text-2xl font-bold text-slate-100 mb-4 flex items-center gap-3">
                <span className="material-symbols-outlined" style={{ color: '#ffb4ab' }}>forum</span>
                Feedback &amp; Support
              </h2>
              <p className="text-base text-[#8888A0] mb-6">
                We welcome your feedback on the accessibility of SignAI Velocity. Please let us know if you encounter accessibility barriers.
              </p>
              <div className="p-6 rounded-lg border border-white/[0.06] flex flex-col md:flex-row gap-6 items-center justify-between" style={{ backgroundColor: '#1d1f27' }}>
                <div>
                  <p className="text-sm font-semibold text-slate-100 mb-1">Contact our Accessibility Team</p>
                  <p className="text-base text-[#8888A0]">Response time is typically within 2 business days.</p>
                </div>
                <button
                  onClick={() => navigate('/contact')}
                  className="text-sm font-semibold px-6 py-3 rounded-lg transition-all flex items-center gap-2 whitespace-nowrap text-white active:scale-95"
                  style={{ backgroundColor: '#2b6cee' }}
                  onMouseEnter={e => ((e.currentTarget as HTMLButtonElement).style.boxShadow = '0 0 15px rgba(43,108,238,0.5)')}
                  onMouseLeave={e => ((e.currentTarget as HTMLButtonElement).style.boxShadow = '')}>
                  <span className="material-symbols-outlined">mail</span>
                  Email Accessibility Support
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-white/[0.06] mt-20" style={{ backgroundColor: '#020817' }}>
        <div className="mx-auto py-12 px-6 flex flex-col md:flex-row justify-between items-center gap-6" style={{ maxWidth: '1280px' }}>
          <div className="text-lg font-black text-slate-200 cursor-pointer" onClick={() => navigate('/')}>Arabic SignAI&nbsp;</div>
          <div className="flex flex-wrap gap-4 justify-center text-xs">
            <button onClick={() => navigate('/privacy-policy')} className="text-slate-500 hover:text-slate-300 transition-colors">Privacy</button>
            <button onClick={() => navigate('/terms-of-service')} className="text-slate-500 hover:text-slate-300 transition-colors">Terms</button>
            <button onClick={() => navigate('/cookie-policy')} className="text-slate-500 hover:text-slate-300 transition-colors">Cookies</button>
            <span className="text-[#6C5CE7] font-medium">Accessibility</span>
          </div>
          <div className="text-xs text-slate-500">© 2026 SignAI Velocity. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
}
