const form = document.querySelector('form');
const controls = document.querySelector('section');
const statusLine = document.querySelector('#status');
form.onsubmit = event => {
    event.preventDefault();
    window.meeting.open(document.querySelector('#url').value, document.querySelector('#name').value);
};
document.querySelector('#share').onclick = () => window.meeting.share();
document.querySelector('#stop').onclick = () => window.meeting.stop();
document.querySelector('#leave').onclick = () => window.meeting.leave();
window.meeting.onState((active, message) => {
    form.hidden = active;
    controls.hidden = !active;
    statusLine.textContent = message;
});
