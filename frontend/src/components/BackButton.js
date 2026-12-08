import React from 'react'
import { useHistory } from 'react-router-dom'

const BackButton = ({ fallback = '/' }) => {
  const history = useHistory()
  const goBack = () => (history.length > 1 ? history.goBack() : history.push(fallback))

  return (
    <button type='button' className='btn btn-light my-3' onClick={goBack}>
      Trở lại
    </button>
  )
}

export default BackButton
