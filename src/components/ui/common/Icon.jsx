const icons = {
  tank: "M5 15h14a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6ZM4 15v-4h14l2 4M7 11V7h8l2 4M14 7l7-4M6 18h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2",
  war: "m3 3 4 1 12 12-3 3L4 7Zm11 18 7-7m-3 4 3 3M14 7l3-3 4-1-1 4-3 3M3 14l7 7m-1-7-4 4 1 1 4-4m-4 3-3 3",
  coop: "M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M16 4.5a4 4 0 0 1 0 7M18 14a4 4 0 0 1 4 4v2",
  gear: "m10 2-.6 2.4-2 .9L5 4.5 2.6 8l1.8 1.8v4.4L2.6 16 5 19.5l2.4-.8 2 .9L10 22h4l.6-2.4 2-.9 2.4.8 2.4-3.5-1.8-1.8V9.8L21.4 8 19 4.5l-2.4.8-2-.9L14 2Zm5.5 10a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v6m0-10v.2",
  arrow: "m9 6 6 6-6 6",
  sound: "M3 9h4l5-5v16l-5-5H3ZM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  muted: "M3 9h4l5-5v16l-5-5H3Zm13 0 6 6m0-6-6 6",
  sight: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM1 12h6m10 0h6M12 1v6m0 10v6m0-11h.1",
  shield: "m12 2 9 4v5q0 6-9 11-9-5-9-11V6Z",
  battery: "M6 5h12v16H6Zm4-3h4m-2 7v8m-4-4h8",
  fuel: "M3 21V4h11v17M2 21h13M4 11h9m1 2h2q1 0 1 2v2a2 2 0 0 0 4 0V8l-4-4m2 3v3h2",
  chute: "M2 12a10 10 0 0 1 20 0Zm0 0 10 10 10-10M12 2q-8 6 0 20 8-14 0-20Z",
  trace: "M2 19Q6 3 14 6m3 2 1 1m2 3 1 2m1 3v2",
};

export default function Icon({ name }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  );
}
