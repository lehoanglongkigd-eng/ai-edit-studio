declare module '*.html?raw' {
  const text: string
  export default text
}
declare module '*.js?raw' {
  const text: string
  export default text
}
declare module '*.ps1?raw' {
  const text: string
  export default text
}
/** nội dung file dạng data:…;base64 */
declare module '*?inline' {
  const url: string
  export default url
}
