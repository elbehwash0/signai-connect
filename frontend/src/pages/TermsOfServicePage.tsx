import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const sections = [
  { id: 'introduction', label: 'Introduction', icon: 'info' },
  { id: 'user-conduct', label: 'User Conduct', icon: 'gavel' },
  { id: 'intellectual-property', label: 'Intellectual Property', icon: 'copyright' },
  { id: 'limitation-liability', label: 'Limitation of Liability', icon: 'warning' },
];

export default function TermsOfServicePage() {
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState('introduction');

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
    <div className="min-h-screen" style={{ backgroundColor: '#11131b', color: '#e1e2ed', fontFamily: 'Lexend, sans-serif' }}>
      {/* TopNavBar */}
      <nav className="fixed top-0 w-full z-50 border-b border-white/[0.06] shadow-sm" style={{ backgroundColor: 'rgba(2,8,23,0.8)', backdropFilter: 'blur(12px)' }}>
        <div className="flex justify-between items-center px-6 h-16 w-full mx-auto" style={{ maxWidth: '1280px' }}>
          <div
            className="text-xl font-bold tracking-tight text-slate-100 cursor-pointer"
            onClick={() => navigate('/')}
          >
            Arabic SignAI&nbsp;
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

      <main className="w-full mx-auto px-6 pt-32 pb-10 flex flex-col lg:flex-row gap-10 items-start" style={{ maxWidth: '1280px' }}>
        {/* Sidebar */}
        <aside
          className="sticky hidden lg:flex flex-col gap-4 p-6 rounded-lg border-r border-white/[0.06] shrink-0"
          style={{ top: '5rem', height: 'calc(100vh - 5rem)', width: '16rem', backgroundColor: 'rgba(15,23,42,0.5)', backdropFilter: 'blur(12px)' }}
        >
          <div className="mb-2">
            <h2 className="text-sm font-bold text-slate-100">Table of Contents</h2>
            <p className="text-xs text-[#8888A0] mt-1">Legal Documentation</p>
          </div>
          <nav className="flex flex-col gap-1 text-sm">
            {sections.map(({ id, label, icon }) => {
              const isActive = activeSection === id;
              return (
                <button
                  key={id}
                  onClick={() => scrollTo(id)}
                  className="flex items-center gap-3 pl-4 py-2 transition-all text-left rounded-r-md"
                  style={{
                    color: isActive ? '#3b82f6' : '#94a3b8',
                    fontWeight: isActive ? '600' : '400',
                    borderLeft: isActive ? '2px solid #3b82f6' : '2px solid transparent',
                    backgroundColor: isActive ? 'rgba(30,41,59,0.3)' : 'transparent',
                  }}
                  onMouseEnter={e => {
                    if (!isActive) {
                      e.currentTarget.style.color = '#e2e8f0';
                      e.currentTarget.style.backgroundColor = 'rgba(30,41,59,0.5)';
                    }
                  }}
                  onMouseLeave={e => {
                    if (!isActive) {
                      e.currentTarget.style.color = '#94a3b8';
                      e.currentTarget.style.backgroundColor = 'transparent';
                    }
                  }}
                >
                  <span className="material-symbols-outlined text-base">{icon}</span>
                  {label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Article */}
        <article className="flex-1 w-full max-w-3xl">
          {/* Page Header */}
          <header className="mb-12">
            <h1 className="text-4xl font-black text-slate-100 mb-4" style={{ letterSpacing: '-0.02em' }}>Terms of Service</h1>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: '#dae2ff' }}>
              <span className="material-symbols-outlined text-sm">history</span>
              <span>Last Updated: April 2026</span>
            </div>
          </header>

          {/* Disclaimer Box */}
          <div
            className="rounded-xl p-6 mb-12 flex flex-col sm:flex-row gap-6 items-start relative overflow-hidden transition-colors duration-300"
            style={{ backgroundColor: 'rgba(39,42,50,0.6)', backdropFilter: 'blur(12px)', border: '1px solid rgba(66,70,84,0.3)' }}
          >
            <div className="absolute top-0 left-0 w-1 h-full" style={{ backgroundColor: '#ffb4ab' }} />
            <div className="p-3 rounded-full shrink-0 flex items-center justify-center" style={{ backgroundColor: 'rgba(147,0,10,0.2)', color: '#ffb4ab' }}>
              <span className="material-symbols-outlined text-xl">warning</span>
            </div>
            <div>
              <h3 className="text-xl font-bold text-slate-100 mb-2">AI Accuracy &amp; Limitations</h3>
              <p className="text-base text-[#8888A0] leading-relaxed">
                SignAI Velocity utilizes advanced machine learning models for Arabic sign language translation. While we strive for high accuracy, AI interpretations may occasionally contain errors, nuances lost in translation, or misinterpretations of regional dialects. This service is designed for educational and communicative enhancement and should <strong className="text-slate-100 font-semibold">not</strong> be used as a sole authoritative source for critical medical, legal, or emergency situations.
              </p>
            </div>
          </div>

          {/* Sections */}
          <div className="space-y-12">
            <section id="introduction" className="scroll-mt-32">
              <h2 className="text-2xl font-bold mb-4" style={{ color: '#dae2ff' }}>1. Introduction</h2>
              <p className="text-base text-[#8888A0] mb-4 leading-relaxed">
                Welcome to SignAI Velocity. By accessing or using our platform, mobile applications, or associated services (collectively, the "Services"), you agree to be bound by these Terms of Service. These terms constitute a legally binding agreement between you and SignAI Velocity regarding your use of our Arabic sign language recognition and educational tools.
              </p>
              <p className="text-base text-[#8888A0] leading-relaxed">
                If you are accessing or using the Services on behalf of a business or entity, you represent and warrant that you have authority to bind that business or entity to these Terms. If you do not agree to all the terms and conditions, you must not access or use the platform.
              </p>
            </section>

            <section id="user-conduct" className="scroll-mt-32">
              <h2 className="text-2xl font-bold mb-4" style={{ color: '#dae2ff' }}>2. User Conduct &amp; Acceptable Use</h2>
              <p className="text-base text-[#8888A0] mb-6 leading-relaxed">
                You agree to use SignAI Velocity only for lawful purposes and in a manner consistent with the technological and educational nature of the platform. You agree not to engage in any of the following prohibited activities:
              </p>
              <ul className="space-y-4 text-base text-[#8888A0]">
                {[
                  { title: 'System Integrity:', body: 'Attempting to reverse engineer, decompile, hack, or otherwise compromise the AI models, data pipelines, or platform infrastructure.' },
                  { title: 'Content Generation:', body: 'Using the service to generate, transmit, or promote obscene, offensive, or harmful content that violates community standards.' },
                  { title: 'Data Scraping:', body: 'Employing automated bots, scrapers, or other tools to extract gesture data, user profiles, or proprietary translation matrices without explicit authorization.' },
                ].map(item => (
                  <li key={item.title} className="flex items-start gap-3 p-4 rounded-lg border" style={{ backgroundColor: 'rgba(29,31,39,0.3)', borderColor: 'rgba(66,70,84,0.2)' }}>
                    <span className="material-symbols-outlined shrink-0 mt-0.5" style={{ color: '#01d85c' }}>check_circle</span>
                    <span><strong>{item.title}</strong> {item.body}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section id="intellectual-property" className="scroll-mt-32">
              <h2 className="text-2xl font-bold mb-4" style={{ color: '#dae2ff' }}>3. Intellectual Property</h2>
              <p className="text-base text-[#8888A0] mb-4 leading-relaxed">
                All content, features, and functionality available through SignAI Velocity, including but not limited to the proprietary AI models, gesture recognition algorithms, UI/UX design, text, graphics, logos, and software, are owned by SignAI Velocity or its licensors and are protected by international copyright, trademark, patent, trade secret, and other intellectual property laws.
              </p>
              <p className="text-base text-[#8888A0] leading-relaxed">
                We grant you a personal, non-exclusive, non-transferable, revocable license to access and use the platform strictly in accordance with these Terms. No right, title, or interest in or to the platform or any content is transferred to you.
              </p>
            </section>

            <section id="limitation-liability" className="scroll-mt-32">
              <h2 className="text-2xl font-bold mb-4" style={{ color: '#dae2ff' }}>4. Limitation of Liability</h2>
              <div className="p-6 rounded-lg border" style={{ backgroundColor: '#191b23', borderColor: 'rgba(66,70,84,0.3)' }}>
                <p className="text-base text-[#8888A0] italic leading-relaxed">
                  To the maximum extent permitted by applicable law, in no event shall SignAI Velocity, its affiliates, directors, employees, or agents be liable for any indirect, punitive, incidental, special, consequential, or exemplary damages, including without limitation damages for loss of profits, goodwill, use, data, or other intangible losses, arising out of or relating to the use of, or inability to use, this service.
                </p>
              </div>
            </section>
          </div>
        </article>
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-white/[0.06] mt-20" style={{ backgroundColor: '#020817' }}>
        <div className="mx-auto py-12 px-6 flex flex-col md:flex-row justify-between items-center gap-6" style={{ maxWidth: '1280px' }}>
          <div className="text-lg font-black text-slate-200 tracking-tight cursor-pointer" onClick={() => navigate('/')}>Arabic SignAI&nbsp;</div>
          <div className="flex gap-6 items-center text-xs">
            <button onClick={() => navigate('/privacy-policy')} className="text-slate-500 hover:text-slate-300 transition-colors">Privacy</button>
            <span className="text-[#6C5CE7]">Terms</span>
            <button onClick={() => navigate('/cookie-policy')} className="text-slate-500 hover:text-slate-300 transition-colors">Cookies</button>
            <button onClick={() => navigate('/accessibility')} className="text-slate-500 hover:text-slate-300 transition-colors">Accessibility</button>
          </div>
          <div className="text-xs text-slate-500">© 2026 Arabic SignAI. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
}
