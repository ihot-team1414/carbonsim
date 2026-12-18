import './style.css'

if (new URLSearchParams(location.search).get('mode') === 'team') {
  void import('./team/app').then(({ playTeam }) => playTeam())
} else {
  void import('./main')
}
