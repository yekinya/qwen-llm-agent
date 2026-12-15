// Dispatch by the requested visual phenomena. Never inspect asset or project names.
const plants=/초원|풀밭|풀잎|풀숲|(?:^|\s)풀(?:들)?(?:의|을|이|과|에)?(?=\s|$)|잔디|들판|수풀|식생|야생화|나뭇잎|갈대|억새|관목|숲|\b(?:grass(?:land)?|meadow|vegetation|foliage|reeds?|shrubs?|forest)\b/i
const ground=/바위|암석|암벽|절벽|돌벽|지면|지형|자갈|흙바닥|토양|\b(?:terrain|boulders?|rocks?|cliffs?|gravel|soil)\b/i
const response=/비산|충돌|흩날|밟[으히아고]|짓밟|접촉\s*(?:반응|효과)|파편|날리[는게]|꺾임|\b(?:contact|collisions?|debris|trampling|scatter on impact)\b/i
const maps=/텍스[처쳐]|노[멀말]\s*맵|알베도|아틀라스|\b(?:textures?|albedo|normal map|roughness map|atlas)\b/i
const paint=/그려|일러스트|사진|배경화면|(?:이미지|그림).{0,12}(?:생성|만들)|\b(?:illustration|photo|wallpaper)\b/i

export function materialRequest(text){
  return maps.test(text) && /생성|만들|제작|저장|이미지|mcp|\b(?:generate|create|save|png|image)\b/i.test(text)
}
export function naturalScene(text){
  if(!(plants.test(text)||ground.test(text)) || /(?:스레드|커넥션|연결|오브젝트|객체)\s*풀|(?:connection|thread|object) pool/i.test(text))return false
  const effect=response.test(text) || /셰이[더딩]|쉐이[더딩]|렌더|모델링|입히|입혀|입힘|군락|피복|흔들|배치|조경|장면|\b(?:scene|render|shader|modeling|wind)\b/i.test(text)
  if(!effect && (paint.test(text)||materialRequest(text)))return false
  return effect || /풍경|디테일|자연스럽|표현|질감|개선|구현|조경|만들어|비교|품질|\b(?:scene|landscape|realistic|improve)\b/i.test(text)
}
export const textureGuide='image/references/textures.md'

export function sceneGuides(text){
  const files=[]
  const plant=plants.test(text), terrain=plant||ground.test(text)
  if(plant)files.push('quality/references/vegetation.md')
  if(response.test(text))files.push('quality/references/contact.md')
  if(terrain)files.push('quality/references/terrain.md')
  if(terrain||maps.test(text))files.push(textureGuide)
  return files
}
