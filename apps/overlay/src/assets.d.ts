// Image imports resolved by Vite to same-origin asset URLs.
declare module '*.png' {
  const url: string;
  export default url;
}
